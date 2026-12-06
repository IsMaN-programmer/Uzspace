import { randomUUID } from "node:crypto";
import { join } from "node:path";
import clipping from "polygon-clipping";
import { matchDistance, minimumArea, type Candidate, type DatasetInfo, type Grid, type MultiPolygon,
  type Position, type Reference, type Ring, type Run, type Step, type Validation } from "../shared/model.js";
import { METHOD_VERSION } from "../shared/model.js";
import { areaOf, boundsOf, contains, distanceToBounds, distanceToLines, lonLat, perimeterOf, separateTouchingRings, withinDistance } from "./geometry.js";
import { readRaster, readReferences, sources } from "./dataset.js";
import { decodeGeometry, openReadOnly } from "./geopackage.js";
import { followupFile, readBuilt, readRadar, readSeasonal, seasonalNoData, type Built, type Radar, type Seasonal } from "./seasonal.js";
import { explain } from "./explain.js";
import { findHotspots, HOTSPOT_SITE_M2 } from "./hotspots.js";
import { checkApprovals, readApprovals } from "./approvals.js";
const BUILT_M2 = 25;   // GHSL 2018: a 10 m cell counts as built-up with at least 25 m2 of built-up surface

// Re-greening test (optional layer layers/s2_maxndvi_2025_aprjul.tif, max NDVI over clear S2 scenes
// 2025-04-01..07-31, i.e. the same season but before the 2025-08-16 comparison scene).
// A crop field harvested or ploughed by August was under a canopy earlier in the season;
// land cleared for construction before spring 2025 was not.
// - SEASONAL_EXCLUDE (0.60): irrigated crops here reach NDVI 0.76-0.83 at canopy (the harvested
//   fields audited in the 2023 scene) and dev unchanged-vegetated points sit at 0.61/0.84, while bare
//   or built land stays below 0.3. A pixel at >= 0.60 in Apr-Jul 2025 had a full canopy in the same
//   season, so its August bareness is treated as seasonal (harvest/ploughing), not construction.
// - SEASONAL_GREEN (0.50): softer level used only for ranking (share of a site that was green).
// - SEASONAL_MIN_OBS (2): at least two clear looks, otherwise the pixel is treated as unknown.
// Known limitation: a field cleared for construction during May-July 2025 also looked green in spring;
// with LANDWATCH_SEASONAL_MODE=rank such pixels are kept and only ranked lower.
const SEASONAL_EXCLUDE = 6000, SEASONAL_GREEN = 5000, SEASONAL_MIN_OBS = 2;
// Follow-up test (optional layer layers/s2_maxndvi_2026_aprjul.tif, same method for Apr-Jul 2026).
// Being green in spring 2025 alone does not separate harvest from construction here: 74% of the AOI
// and 3 of 4 dev construction points were green then, because fields were cleared during the season.
// The next season does separate them: a pixel green (max NDVI >= 0.50) in BOTH Apr-Jul 2025 and
// Apr-Jul 2026 is still in a crop/vegetation cycle (cropCycleShare); a pixel that did not return to
// vegetation in 2026 after its 2025 change stayed cleared or built. Ranking only; detection unchanged.
// Radar (optional layer layers/s1_change_2023_2025.tif, Sentinel-1 VV change 2025-2023 per same-geometry
// track, averaged): new buildings add double-bounce, so VV rises. RADAR_RISE_DB (+2 dB) on the site median:
// audited top-20 construction sites have a median of +2.2 dB, crop-cycle sites -1.0 dB (only 1.0% reach
// +2 dB), and the 95th percentile of a 5x5 background median is +2.1 dB. Sites under RADAR_MIN_PX pixels
// are too small for a stable radar median. Drops are not used: harvest also lowers VV. Ranking only.
const RADAR_RISE_DB = 2, RADAR_MIN_PX = 20;
type SeasonalMode = "exclude" | "rank" | "off";
function seasonalMode(): SeasonalMode {
  const mode = process.env.LANDWATCH_SEASONAL_MODE ?? "rank";
  if (mode !== "exclude" && mode !== "rank" && mode !== "off") throw new Error("LANDWATCH_SEASONAL_MODE must be exclude, rank or off.");
  return mode;
}

function ratio(left: number, right: number) {
  return (left - right) / (left + right || 1);
}

function median(values: number[]) {
  const sorted = [...values].sort((x, y) => x - y), mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function quality(value: number) {
  return value === 4 || value === 5 || value === 7;
}

function brightness(data: Uint16Array, i: number) {
  return (data[i] + data[i + 1] + data[i + 2] + data[i + 4]) / 40000;
}

// Mean of the three visible bands (B02, B03, B04) as 0-1 reflectance (the raster
// stores reflectance * 10000).
function visible(data: Uint16Array, i: number) {
  return (data[i] + data[i + 1] + data[i + 2]) / 30000;
}

// Bare Soil Index: ((B11+B04)-(B08+B02)) / ((B11+B04)+(B08+B02)).
function bsi(data: Uint16Array, i: number) {
  return ratio(data[i + 4] + data[i + 2], data[i + 3] + data[i]);
}

function world(grid: Grid, column: number, row: number): Position {
  return [grid.west + column * grid.pixel, grid.north - row * grid.pixel];
}

function clamp(value: number, low: number, high: number) {
  return Math.min(high, Math.max(low, value));
}

function signals(a: Uint16Array, b: Uint16Array, qa: Uint8Array, qb: Uint8Array, dataset: DatasetInfo,
    seasonal: Seasonal | null, exclude: boolean) {
  const grid = dataset.grid;
  const size = grid.width * grid.height;
  const levels = new Uint8Array(size);
  const mask = new Uint8Array(size);
  const structureFired = new Uint8Array(size);
  let seasonalExcluded = 0;

  for (let p = 0; p < size; p++) {
    if (!quality(qa[p]) || !quality(qb[p])) continue;
    const i = p * 6;
    if (a[i] === 65535 || b[i] === 65535 || a[i + 3] === 65535 || b[i + 3] === 65535 ||
        a[i + 4] === 65535 || b[i + 4] === 65535) continue;

    const vegetation = ratio(b[i + 3], b[i + 2]);
    const oldVegetation = ratio(a[i + 3], a[i + 2]);
    const vegetationLoss = oldVegetation - vegetation;
    const swirShift = Math.abs(ratio(b[i + 4], b[i + 3]) - ratio(a[i + 4], a[i + 3]));
    const bright = brightness(b, i);
    const brightening = bright - brightness(a, i);

    // Thresholds are derived from the eight development windows only.
    // A previously exposed surface can change without losing additional vegetation.
    const clearing = vegetation <= 0.56 && vegetationLoss >= 0.18 && brightening >= 0.021 && swirShift >= 0.064;
    const hardSurface = vegetation <= 0.265 && bright >= 0.167 && brightening >= 0.015 && swirShift >= 0.083;
    const weak = vegetation <= 0.58 && brightening >= 0.011 &&
      (vegetationLoss >= 0.13 && swirShift >= 0.045 ||
       vegetation <= 0.30 && bright >= 0.155 && swirShift >= 0.065);

    // Structure ATTRIBUTE, used for ranking only (never adds pixels to the mask).
    // Dev points, 3x3 means: DEV-01 building dVis 0.033, BSI -0.058; unchanged DEV-05/06/07
    // dVis 0.006/0.013/0.000. Used as a detection gate it added ~1,800 noisy sites, because
    // dry bright stubble fields can also reach BSI < 0.08, so it stays a soft ranking signal.
    const dVis = visible(b, i) - visible(a, i);
    const bsi2025 = bsi(b, i);
    const structure = dVis >= 0.025 && bsi2025 < 0.08 && vegetation <= 0.55;

    if (!clearing && !hardSurface && !weak) continue;
    const c = p % grid.width, r = (p - c) / grid.width;
    if (!contains(world(grid, c + 0.5, r + 0.5), dataset.boundary)) continue;
    if (exclude && seasonal && seasonal.observations[p] >= SEASONAL_MIN_OBS &&
        seasonal.maxNdvi[p] !== seasonalNoData && seasonal.maxNdvi[p] >= SEASONAL_EXCLUDE) {
      seasonalExcluded++;
      continue;
    }
    levels[p] = clearing || hardSurface ? 2 : 1;
    if (structure) structureFired[p] = 1;
  }

  // Select local clusters supported by neighbouring strong pixels.
  for (let p = 0; p < size; p++) {
    if (!levels[p]) continue;
    const c = p % grid.width, r = (p - c) / grid.width;
    let support = 0;
    for (let row = Math.max(0, r - 1); row <= Math.min(grid.height - 1, r + 1); row++) {
      for (let col = Math.max(0, c - 1); col <= Math.min(grid.width - 1, c + 1); col++) {
        if (levels[row * grid.width + col] === 2) support++;
      }
    }
    mask[p] = support >= (levels[p] === 2 ? 4 : 6) ? 1 : 0;
  }
  return { mask, structureFired, seasonalExcluded };
}

type Road = { highway: string; bounds: [number, number, number, number]; lines: Ring[] };

// Trunk/primary/secondary roads only, matching the instructed road-context classes.
function loadRoads(path: string): Road[] {
  const db = openReadOnly(join(path, sources.roads));
  try {
    const rows = db.prepare(
      "SELECT geom, highway FROM osm_roads WHERE highway IN ('trunk','trunk_link','primary','secondary')"
    ).all();
    return rows.map(row => {
      if (!(row.geom instanceof Uint8Array)) throw new Error("Invalid osm_roads geometry.");
      const shape = decodeGeometry(row.geom);
      if (shape.type !== "lines") throw new Error("Expected line geometry for osm_roads.");
      return { highway: String(row.highway), bounds: boundsOf(shape.lines.map(line => [line])), lines: shape.lines };
    });
  } finally {
    db.close();
  }
}

// Nearest trunk/primary/secondary road, bounding-box prefiltered to stay fast.
function nearestRoad(point: Position, roads: Road[]) {
  let distance = Infinity;
  let highway: string | null = null;
  for (const road of roads) {
    if (distanceToBounds(point, road.bounds) >= distance) continue;
    const candidate = distanceToLines(point, road.lines);
    if (candidate < distance) { distance = candidate; highway = road.highway; }
  }
  return { distance, highway };
}

function componentGeometry(cells: Int32Array, grid: Grid, boundary: MultiPolygon): MultiPolygon {
  cells.sort();
  const rectangles: MultiPolygon = [];
  for (let i = 0; i < cells.length;) {
    const p = cells[i++];
    const row = Math.floor(p / grid.width), left = p % grid.width;
    let right = left + 1;
    while (right < grid.width && i < cells.length && cells[i] === row * grid.width + right) {
      right++;
      i++;
    }
    rectangles.push([[
      world(grid, left, row), world(grid, left, row + 1), world(grid, right, row + 1),
      world(grid, right, row), world(grid, left, row),
    ]]);
  }
  const parts: MultiPolygon[] = [];
  for (let start = 0; start < rectangles.length; start += 384) {
    const chunk = rectangles.slice(start, start + 384);
    parts.push(clipping.union(chunk[0], ...chunk.slice(1)) as MultiPolygon);
  }
  const united = parts.length === 1 ? parts[0] : clipping.union(parts[0], ...parts.slice(1)) as MultiPolygon;
  return clipping.intersection(united, boundary) as MultiPolygon;
}

function signed(number: number) {
  return (number >= 0 ? "+" : "−") + Math.abs(number).toFixed(3);
}

function detect(a: Uint16Array, b: Uint16Array, qa: Uint8Array, qb: Uint8Array, dataset: DatasetInfo, roads: Road[],
    seasonal: Seasonal | null, followup: Seasonal | null, radar: Radar | null, mode: SeasonalMode, progress: (step: Step) => void,
    built: Built | null = null) {
  const grid = dataset.grid;
  const { mask, structureFired, seasonalExcluded } = signals(a, b, qa, qb, dataset, seasonal, mode === "exclude");
  progress("Grouping candidate sites");
  const queue = new Int32Array(mask.length);
  const patches: { site: Candidate; score: number }[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start]) continue;
    let tail = 0;
    let sumC = 0, sumR = 0, sumCC = 0, sumRR = 0, sumCR = 0;
    let ndvi23Sum = 0, ndvi25Sum = 0, ndbiChange = 0, brightnessChange = 0, dVisSum = 0, bsi25Sum = 0, structureCount = 0;
    let seasonalSeen = 0, seasonalGreen = 0, seasonalSum = 0, seasonalObs = 0;
    let followSeen = 0, followGreen = 0, followSum = 0, cycleCount = 0, clearedCount = 0;
    const vvValues: number[] = [], vhValues: number[] = [];
    let builtSeen = 0, builtCount = 0;
    const enqueue = (p: number) => {
      if (mask[p]) { mask[p] = 0; queue[tail++] = p; }
    };
    enqueue(start);
    for (let next = 0; next < tail; next++) {
      const p = queue[next], c = p % grid.width, r = (p - c) / grid.width, i = p * 6;
      sumC += c + 0.5;
      sumR += r + 0.5;
      if (built && built.surface[p] !== 255) { builtSeen++; if (built.surface[p] >= BUILT_M2) builtCount++; }
      if (radar && radar.tracks[p] > 0 && radar.vv[p] !== seasonalNoData) {
        vvValues.push(radar.vv[p] / 100);
        if (radar.vh[p] !== seasonalNoData) vhValues.push(radar.vh[p] / 100);
      }
      sumCC += (c + 0.5) ** 2;
      sumRR += (r + 0.5) ** 2;
      sumCR += (c + 0.5) * (r + 0.5);
      ndvi23Sum += ratio(a[i + 3], a[i + 2]);
      ndvi25Sum += ratio(b[i + 3], b[i + 2]);
      ndbiChange += ratio(b[i + 4], b[i + 3]) - ratio(a[i + 4], a[i + 3]);
      brightnessChange += brightness(b, i) - brightness(a, i);
      dVisSum += visible(b, i) - visible(a, i);
      bsi25Sum += bsi(b, i);
      structureCount += structureFired[p];
      if (seasonal && seasonal.observations[p] >= SEASONAL_MIN_OBS && seasonal.maxNdvi[p] !== seasonalNoData) {
        seasonalSeen++;
        seasonalSum += seasonal.maxNdvi[p] / 10000;
        seasonalObs += seasonal.observations[p];
        if (seasonal.maxNdvi[p] >= SEASONAL_GREEN) seasonalGreen++;
        if (followup && followup.observations[p] >= SEASONAL_MIN_OBS && followup.maxNdvi[p] !== seasonalNoData) {
          followSeen++;
          followSum += followup.maxNdvi[p] / 10000;
          const green25 = seasonal.maxNdvi[p] >= SEASONAL_GREEN, green26 = followup.maxNdvi[p] >= SEASONAL_GREEN;
          if (green26) followGreen++;
          if (green25 && green26) cycleCount++;          // green both springs: ongoing crop/vegetation cycle
          if (green25 && !green26) clearedCount++;       // cleared during 2025 and still non-vegetated in 2026
        }
      }
      for (let row = Math.max(0, r - 1); row <= Math.min(grid.height - 1, r + 1); row++) {
        for (let col = Math.max(0, c - 1); col <= Math.min(grid.width - 1, c + 1); col++) enqueue(row * grid.width + col);
      }
    }
    if (tail * grid.pixel ** 2 < minimumArea) continue;
    const cells = queue.subarray(0, tail);
    const raw = componentGeometry(cells, grid, dataset.boundary);
    const areaM2 = areaOf(raw);
    const perimeterM = perimeterOf(raw);
    const polygons = separateTouchingRings(raw);
    // Principal-axis length from the pixel second moments (a uniform strip of length L has variance
    // L^2/12 along its axis); width = area / length. Used by the "road" change_type rule.
    const mc = sumC / tail, mr = sumR / tail;
    const vcc = sumCC / tail - mc * mc, vrr = sumRR / tail - mr * mr, vcr = sumCR / tail - mc * mr;
    const major = (vcc + vrr) / 2 + Math.sqrt(((vcc - vrr) / 2) ** 2 + vcr * vcr);
    const lengthM = Math.max(grid.pixel, Math.sqrt(12 * major) * grid.pixel);
    if (areaM2 + 0.00001 < minimumArea) continue;
    let best = Infinity;
    // Representative point: the centroid of pixel centres if it lies strictly inside (>= 1 m from any
    // edge), otherwise the nearest pixel centre that does. A centroid can fall exactly on a pixel edge,
    // which is on the boundary rather than inside.
    const inside = (point: Position) => contains(point, polygons) && distanceToLines(point, polygons.flat()) >= 1;
    let projectedPoint = world(grid, sumC / tail, sumR / tail);
    if (!inside(projectedPoint)) {
      for (const p of cells) {
        const c = p % grid.width, r = (p - c) / grid.width;
        const distance = (c + 0.5 - sumC / tail) ** 2 + (r + 0.5 - sumR / tail) ** 2;
        const point = world(grid, c + 0.5, r + 0.5);
        if (distance < best && inside(point)) { best = distance; projectedPoint = point; }
      }
    }
    const ndvi2023 = ndvi23Sum / tail, ndvi2025 = ndvi25Sum / tail;
    // Site-level water filter: a mean 2025 NDVI below 0 means the site is now open water
    // (pond, canal, flooded pit), not land change. Applied per site rather than per pixel
    // because a pixel mask also removed wet pixels inside dev earthworks site DEV-04.
    if (ndvi2025 < 0) continue;
    const vegetation = ndvi2025 - ndvi2023, swir = ndbiChange / tail, bright = brightnessChange / tail;
    const dVis = dVisSum / tail, bsi2025 = bsi25Sum / tail, structureShare = structureCount / tail;

    const { distance: roadDistanceM, highway: roadClass } = nearestRoad(projectedPoint, roads);
    // sizeTerm: 0 at 0.1 ha, 1 at 100 ha (log-scaled so a 5 ha and a 50 ha site aren't
    // treated as linearly 10x apart).
    const sizeTerm = clamp(Math.log10(areaM2 / 1000) / 3, 0, 1);
    // structTerm: saturates once 30%+ of the site's pixels show direct structure evidence.
    const structTerm = clamp(structureShare / 0.3, 0, 1);
    // brightTerm: saturates at 0.10 mean visible-band reflectance increase.
    const brightTerm = clamp(dVis / 0.10, 0, 1);
    // roadTerm: full weight within 200 m of a trunk/primary/secondary road, linearly down to 0 at 2 km.
    const roadTerm = clamp(1 - Math.max(0, roadDistanceM - 200) / 1800, 0, 1);
    // agriPenalty: field-sized green -> bare-soil change with no structure evidence is
    // most likely harvest or ploughing; large zones are exempt because the New Tashkent
    // core itself is a green -> bare-soil change.
    const agriPenalty = ndvi2023 >= 0.6 && ndvi2025 <= 0.3 && bsi2025 >= 0.10 && structureShare < 0.10 && areaM2 < 500_000 ? 1 : 0;
    // Seasonal evidence (only when the re-greening layer exists and covers at least half the site):
    // seasonalShare = share of observed pixels that were green (max NDVI >= 0.50) in Apr-Jul 2025.
    const seasonalCoverage = seasonalSeen / tail;
    const seasonalUsed = Boolean(seasonal) && mode !== "off" && seasonalCoverage >= 0.5;
    const seasonalShare = seasonalSeen ? seasonalGreen / seasonalSeen : 0;
    const seasonalMaxNdvi = seasonalSeen ? seasonalSum / seasonalSeen : null;
    // persistTerm: rewards change that stayed non-vegetated through the 2025 season.
    const followupUsed = seasonalUsed && Boolean(followup) && followSeen / tail >= 0.5;
    const cropCycleShare = followSeen ? cycleCount / followSeen : 0;
    const clearedShare = followSeen ? clearedCount / followSeen : 0;
    const followupGreenShare = followSeen ? followGreen / followSeen : 0;
    const followupMaxNdvi = followSeen ? followSum / followSeen : null;
    // With the 2026 layer: persistence = share NOT in a two-spring crop cycle; penalty only when most of
    // the site was green in both springs. Without it: the 2025-only rule (green in spring 2025).
    const persistTerm = followupUsed ? 1 - cropCycleShare : seasonalUsed ? 1 - seasonalShare : 0;
    const seasonalPenalty = followupUsed ? (cropCycleShare >= 0.5 ? 1 : 0) : seasonalUsed && seasonalShare >= 0.5 ? 1 : 0;
    // Without the layer the original two-date score is kept unchanged; with it, direct seasonal
    // evidence replaces the two-date agriPenalty heuristic.
    // Radar: site medians of the VV/VH change; used when it covers at least half the site.
    const radarUsed = Boolean(radar) && vvValues.length >= 0.5 * tail;
    const builtUsed = Boolean(built) && builtSeen >= 0.5 * tail;
    const builtShare2018 = builtUsed ? builtCount / builtSeen : null;
    const s1VvChange = radarUsed ? median(vvValues) : null;
    const s1VhChange = radarUsed && vhValues.length ? median(vhValues) : null;
    const radarConfirmed = s1VvChange !== null && tail >= RADAR_MIN_PX && s1VvChange >= RADAR_RISE_DB;
    // radarTerm: 0 at <= 0 dB, 1 at >= +4 dB (double the confirmation level).
    const radarTerm = s1VvChange !== null && tail >= RADAR_MIN_PX ? clamp(s1VvChange / 4, 0, 1) : 0;
    // A site green in both springs is not penalised when radar confirms a structure (e.g. a building
    // among gardens, like dev point DEV-01).
    const penalty = radarConfirmed ? 0 : seasonalPenalty;
    const score = seasonalUsed && radarUsed
      ? 0.25 * structTerm + 0.20 * sizeTerm + 0.10 * brightTerm + 0.15 * roadTerm + 0.15 * persistTerm + 0.15 * radarTerm - 0.30 * penalty
      : seasonalUsed
      ? 0.30 * structTerm + 0.25 * sizeTerm + 0.15 * brightTerm + 0.15 * roadTerm + 0.15 * persistTerm - 0.30 * seasonalPenalty
      : 0.35 * structTerm + 0.25 * sizeTerm + 0.20 * brightTerm + 0.20 * roadTerm - 0.30 * agriPenalty;

    patches.push({ score, site: {
      id: "", rank: 0, status: "requires_review", areaM2: Math.round(areaM2 * 100) / 100,
      location: lonLat(projectedPoint), projectedPoint, polygons, bounds: boundsOf(polygons),
      priorityReason: "", evidence: "", // filled by explain() once ranks are known
      metrics: { ndvi2023, ndvi2025, dVis, bsi2025, structureShare, roadDistanceM, roadClass,
        sizeTerm, structTerm, brightTerm, roadTerm, agriPenalty, score,
        seasonalUsed, seasonalShare, seasonalCoverage, seasonalMaxNdvi, persistTerm, seasonalPenalty,
        seasonalObsMean: seasonalSeen ? seasonalObs / seasonalSeen : 0, ndbiChange: swir,
        followupUsed, cropCycleShare, clearedShare, followupGreenShare, followupMaxNdvi,
        perimeterM, widthM: areaM2 / lengthM, lengthM,
        radarUsed, s1VvChange, s1VhChange, radarConfirmed, radarTerm, seasonalPenaltyApplied: penalty, builtUsed, builtShare2018 },
      changeType: "other", confidence: "medium", sensorsUsed: radarUsed ? "S2+S1" : "S2",
      hotspots: areaM2 >= HOTSPOT_SITE_M2
        ? findHotspots(cells, grid.width, structureFired, seasonalUsed ? seasonal : null, followupUsed ? followup : null,
            radarUsed ? radar : null, (column, row) => world(grid, column, row), lonLat)
        : [],
    } });
  }
  const sites = patches.sort((a, b) => b.score - a.score || b.site.areaM2 - a.site.areaM2)
    .map(({site}, i) => ({ ...site, rank: i + 1, id: "CHG-" + String(i + 1).padStart(3, "0") }))
    .map((site, _, all) => ({ ...site, ...explain(site, all.length, dataset.beforeDate, dataset.afterDate) }));
  return { sites, seasonalExcluded };
}

function checkReference(reference: Reference, sites: Candidate[]): Validation {
  const [x, y] = reference.position;
  const match = sites.find(site => {
    const [left, bottom, right, top] = site.bounds;
    return x >= left - matchDistance && x <= right + matchDistance &&
      y >= bottom - matchDistance && y <= top + matchDistance && withinDistance(reference.position, site.polygons, matchDistance);
  });
  const flagged = Boolean(match);
  // Distance to the nearest candidate polygon (0 inside), reported per point; matching itself is unchanged.
  let distanceM = Infinity;
  for (const site of sites) {
    if (distanceToBounds(reference.position, site.bounds) >= distanceM) continue;
    const d = contains(reference.position, site.polygons) ? 0 : distanceToLines(reference.position, site.polygons.flat());
    if (d < distanceM) distanceM = d;
  }
  const category = reference.label === "uncertain" ? "Uncertain case"
    : reference.label === "construction_change" ? (flagged ? "Supported detection" : "Missed change")
    : flagged ? "False positive" : "Correctly unchanged";
  return { ...reference, flagged, siteId: match?.id ?? null, siteRank: match?.rank ?? null,
    distanceM: Math.round(distanceM * 10) / 10, category };
}

export async function analyze(dataset: DatasetInfo, progress: (step: Step) => void, split: "validation" | "development" = "validation"): Promise<Run> {
  progress("Reading local dataset");
  const grid = dataset.grid;
  const [a, b, qa, qb] = await Promise.all([
    readRaster(join(dataset.path, sources.before), 6, grid),
    readRaster(join(dataset.path, sources.after), 6, grid),
    readRaster(join(dataset.path, sources.beforeScl), 1, grid),
    readRaster(join(dataset.path, sources.afterScl), 1, grid),
  ]);
  progress("Comparing images");
  const roads = loadRoads(dataset.path);
  const mode = seasonalMode();
  const seasonal = mode === "off" ? null : await readSeasonal(grid);
  const followup = seasonal ? await readSeasonal(grid, followupFile) : null;
  const radar = await readRadar(grid);
  const built = await readBuilt(grid);
  const { sites, seasonalExcluded } = detect(a, b, qa, qb, dataset, roads, seasonal, followup, radar, mode, progress, built);
  // Optional extension: SYNTHETIC approval records (demo only; never changes status, rank or score).
  const approvals = readApprovals();
  if (approvals) checkApprovals(sites, approvals.records, dataset.beforeDate, dataset.afterDate);
  progress("Checking reference points");
  const validation = readReferences(dataset.path, split).map(point => checkReference(point, sites));
  progress("Saving results");
  return {
    id: randomUUID(), method: METHOD_VERSION, datasetKey: dataset.key, createdAt: new Date().toISOString(),
    sites, validation, minimumAreaM2: minimumArea,
    seasonal: seasonal && mode !== "off" ? { mode, file: seasonal.path, excludedPixels: seasonalExcluded,
      followupFile: followup?.path ?? null } : null,
    radarFile: radar?.path ?? null,
    approvals: approvals ? { file: approvals.path, records: approvals.records } : null,
    builtFile: built?.path ?? null,
    areaM2: Math.round(sites.reduce((sum, site) => sum + site.areaM2, 0) * 100) / 100,
  };
}
