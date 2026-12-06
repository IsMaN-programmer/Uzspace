import clipping from "polygon-clipping";
import { matchDistance, minimumArea, type Candidate, type DatasetInfo, type Grid, type MultiPolygon, type Position, type Reference, type Run, type Step, type Validation } from "./model.js";
import { areaOf, boundsOf, contains, lonLat, withinDistance } from "../server/geometry.js";

function ratio(left: number, right: number) {
  return (left - right) / (left + right || 1);
}

function quality(value: number) {
  return value === 4 || value === 5 || value === 7;
}

function brightness(data: Uint16Array, i: number) {
  return (data[i] + data[i + 1] + data[i + 2] + data[i + 4]) / 40000;
}

function hasReflectance(data: Uint16Array, offset: number) {
  return data[offset] !== 65535 && data[offset + 1] !== 65535 && data[offset + 2] !== 65535 &&
    data[offset + 3] !== 65535 && data[offset + 4] !== 65535 && data[offset + 5] !== 65535;
}

function world(grid: Grid, column: number, row: number): Position {
  return [grid.west + column * grid.pixel, grid.north - row * grid.pixel];
}

export type LandContext = { cover: Uint8Array; septemberNdvi: Uint8Array };
const cropland = 40;

type Footprint = Pick<DatasetInfo, "grid" | "boundary">;
function signals(a: Uint16Array, b: Uint16Array, qa: Uint8Array, qb: Uint8Array, dataset: Footprint, land: LandContext | null) {
  const grid = dataset.grid;
  const size = grid.width * grid.height;
  const strength = new Float32Array(size);
  const levels = new Uint8Array(size);
  const mask = new Uint8Array(size);
  const core = new Uint8Array(size);
  const possibleField = new Uint8Array(size);
  const regrowth = new Uint8Array(size);
  const fieldPatch = new Uint8Array(size);
  const afterBrightness = new Float32Array(size);
  const afterVegetation = new Float32Array(size);

  for (let p = 0; p < size; p++) {
    if (!quality(qa[p]) || !quality(qb[p])) continue;
    const i = p * 6;
    if (!hasReflectance(a, i) || !hasReflectance(b, i)) continue;
    const oldVegetation = ratio(a[i + 3], a[i + 2]);
    const vegetation = ratio(b[i + 3], b[i + 2]);
    const vegetationLoss = oldVegetation - vegetation;
    const ndbiChange = ratio(b[i + 4], b[i + 3]) - ratio(a[i + 4], a[i + 3]);
    const swirShift = Math.abs(ndbiChange);
    const bright = brightness(b, i);
    const brightening = bright - brightness(a, i);
    afterBrightness[p] = bright;
    afterVegetation[p] = vegetation;
    const bareSoil = ratio(b[i + 4] + b[i + 2], b[i + 3] + b[i]);
    const followUp = (land?.septemberNdvi[p] ?? 0) / 100 - 1.01;
    if (land?.cover[p] === cropland && followUp >= 0.48 && followUp - vegetation >= 0.19) regrowth[p] = 1;
    if (oldVegetation >= 0.33 && vegetationLoss >= 0.12 && vegetation <= 0.35 &&
        bareSoil >= 0.06 && ndbiChange >= 0.03 && brightening < 0.12) {
      possibleField[p] = 1;
    }

    // The held-out reference set does not participate in mask construction.
    // A previously exposed surface can change without losing additional vegetation.
    const clearing = vegetation <= 0.56 && vegetationLoss >= 0.18 && brightening >= 0.021 && swirShift >= 0.064;
    const hardSurface = vegetation <= 0.265 && bright >= 0.167 && brightening >= 0.015 && swirShift >= 0.083;
    const grading = vegetation <= 0.30 && vegetationLoss >= 0.18 && brightening >= 0.080 && !regrowth[p];
    // A new dark, spectrally neutral surface can replace bright bare ground, e.g. paving.
    // Require agreement in both SWIR bands and reject vegetated land, crop context and open water.
    const darkerSurface = qa[p] === 5 && qb[p] === 5 && land?.cover[p] !== cropland &&
      oldVegetation < 0.28 && vegetation < 0.22 && bright >= 0.045 && bright <= 0.16 &&
      brightening <= -0.045 && swirShift >= 0.055 && b[i+4] < a[i+4] * 0.73 && b[i+5] < a[i+5] * 0.73 &&
      ratio(b[i+1], b[i+3]) < 0 && Math.abs(ratio(b[i], b[i+2])) < 0.22;
    const weak = vegetation <= 0.58 && brightening >= 0.011 &&
      (vegetationLoss >= 0.13 && swirShift >= 0.045 ||
       vegetation <= 0.30 && bright >= 0.155 && swirShift >= 0.065);
    const brightClearingEdge = vegetation <= 0.31 && vegetationLoss >= 0.15 && brightening >= 0.070;
    if (!clearing && !hardSurface && !grading && !darkerSurface && !weak && !brightClearingEdge) continue;
    const c = p % grid.width, r = (p - c) / grid.width;
    if (!contains(world(grid, c + 0.5, r + 0.5), dataset.boundary)) continue;
    levels[p] = clearing || hardSurface || grading || darkerSurface ? 2 : weak ? 1 : 3;
    strength[p] = Math.min(1.5, Math.max(0, vegetationLoss)) * 1.7 + swirShift * 1.8 + Math.abs(brightening) * 4;
  }

  // Establish the original mask and its dense cores before tracing nearby edges.
  for (let p = 0; p < size; p++) {
    if (!levels[p] || levels[p] === 3) continue;
    const c = p % grid.width, r = (p - c) / grid.width;
    let support = 0;
    let recurring = 0;
    for (let row = Math.max(0, r - 1); row <= Math.min(grid.height - 1, r + 1); row++) {
      for (let col = Math.max(0, c - 1); col <= Math.min(grid.width - 1, c + 1); col++) {
        const neighbour = row * grid.width + col;
        if (levels[neighbour] === 2) support++;
        recurring += regrowth[neighbour];
      }
    }
    if (levels[p] === 2 && support >= 4) mask[p] = core[p] = 1;
    if (levels[p] === 1 && support >= 6) mask[p] = 1;
    if (regrowth[p] && recurring >= 5) fieldPatch[p] = 1;
  }
  for (let p = 0; p < size; p++) {
    if (!levels[p] || mask[p]) continue;
    const c = p % grid.width, r = (p - c) / grid.width;
    let support = 0;
    let recurring = 0;
    for (let row = Math.max(0, r - 1); row <= Math.min(grid.height - 1, r + 1); row++) {
      for (let col = Math.max(0, c - 1); col <= Math.min(grid.width - 1, c + 1); col++) {
        const neighbour = row * grid.width + col;
        if (core[neighbour] && Math.abs(afterBrightness[neighbour] - afterBrightness[p]) <= 0.037 &&
            Math.abs(afterVegetation[neighbour] - afterVegetation[p]) <= 0.15) support++;
        recurring += regrowth[neighbour];
      }
    }
    if (support >= 3) mask[p] = 1;
    if (regrowth[p] && recurring >= 5) fieldPatch[p] = 1;
  }
  return { mask, strength, possibleField, afterBrightness, fieldPatch };
}

function uniformFieldPixel(pixel: number, grid: Grid, possibleField: Uint8Array, afterBrightness: Float32Array) {
  if (!possibleField[pixel]) return false;
  const col = pixel % grid.width, row = (pixel - col) / grid.width;
  let similar = 0;
  for (let y = Math.max(0, row - 2); y <= Math.min(grid.height - 1, row + 2); y++) {
    for (let x = Math.max(0, col - 2); x <= Math.min(grid.width - 1, col + 2); x++) {
      const neighbour = y * grid.width + x;
      if (possibleField[neighbour] && Math.abs(afterBrightness[neighbour] - afterBrightness[pixel]) <= 0.034) similar++;
    }
  }
  return similar >= 16;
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

export function detect(a: Uint16Array, b: Uint16Array, qa: Uint8Array, qb: Uint8Array, dataset: Footprint,
  land: LandContext | null, progress: (step: Step) => void, geographic: (p: Position) => Position = lonLat): Candidate[] {
  const grid = dataset.grid;
  const { mask, strength, possibleField, afterBrightness, fieldPatch } = signals(a, b, qa, qb, dataset, land);
  progress("Grouping candidate sites");
  const queue = new Int32Array(mask.length);
  const patches: { site: Candidate; score: number }[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start]) continue;
    const seasonal = Boolean(fieldPatch[start]);
    let tail = 0;
    let sumC = 0, sumR = 0, evidence = 0;
    let ndviChange = 0, ndbiChange = 0, brightnessChange = 0;
    let cropPixels = 0, denseVegetation = 0, exposedSoil = 0;
    const enqueue = (p: number) => {
      if (mask[p] && Boolean(fieldPatch[p]) === seasonal) { mask[p] = 0; queue[tail++] = p; }
    };
    enqueue(start);
    for (let next = 0; next < tail; next++) {
      const p = queue[next], c = p % grid.width, r = (p - c) / grid.width, i = p * 6;
      sumC += c + 0.5;
      sumR += r + 0.5;
      evidence += strength[p];
      const oldVegetation = ratio(a[i + 3], a[i + 2]);
      const newVegetation = ratio(b[i + 3], b[i + 2]);
      ndviChange += newVegetation - oldVegetation;
      ndbiChange += ratio(b[i + 4], b[i + 3]) - ratio(a[i + 4], a[i + 3]);
      brightnessChange += brightness(b, i) - brightness(a, i);
      if (land?.cover[p] === cropland) cropPixels++;
      if (oldVegetation >= 0.60) denseVegetation++;
      if (newVegetation <= 0.34 && ratio(b[i + 4] + b[i + 2], b[i + 3] + b[i]) >= 0.055) exposedSoil++;
      for (let row = Math.max(0, r - 1); row <= Math.min(grid.height - 1, r + 1); row++) {
        for (let col = Math.max(0, c - 1); col <= Math.min(grid.width - 1, c + 1); col++) enqueue(row * grid.width + col);
      }
    }
    if (tail * grid.pixel ** 2 < minimumArea) continue;
    const cells = queue.subarray(0, tail);
    let fieldPixels = 0, soilPixels = 0;
    for (const p of cells) {
      soilPixels += possibleField[p];
      if (uniformFieldPixel(p, grid, possibleField, afterBrightness)) fieldPixels++;
    }
    const cropFraction = cropPixels / tail;
    const fieldFraction = fieldPixels / tail;
    const denseBefore = denseVegetation / tail;
    const vegetation = ndviChange / tail, swir = ndbiChange / tail, bright = brightnessChange / tail;
    // Large, persistently bright grading sites can be built on former cropland.
    const cropTransition = cropFraction >= 0.60 && bright < 0.078 &&
      (soilPixels / tail >= 0.30 || vegetation < -0.16 && swir > 0.06);
    // Freshly tilled soil can also be very bright after a dense, continuous crop canopy disappears.
    const harvestPattern = cropFraction >= 0.42 && denseBefore >= 0.78 &&
      vegetation <= -0.35 && swir >= 0.08 && exposedSoil / tail >= 0.60;
    const fieldLike = seasonal || cropTransition || harvestPattern || fieldFraction >= 0.40 && bright < 0.078;
    const polygons = componentGeometry(cells, grid, dataset.boundary);
    const areaM2 = areaOf(polygons);
    if (areaM2 + 0.00001 < minimumArea) continue;
    let best = Infinity;
    let projectedPoint: Position | undefined;
    for (const p of cells) {
      const c = p % grid.width, r = (p - c) / grid.width;
      const distance = (c + 0.5 - sumC / tail) ** 2 + (r + 0.5 - sumR / tail) ** 2;
      if (distance >= best) continue;
      const point = world(grid, c + 0.5, r + 0.5);
      if (contains(point, polygons)) { best = distance; projectedPoint = point; }
    }
    if (!projectedPoint) continue;
    const mappedArea = Math.round(areaM2 * 100) / 100;
    const reason = seasonal
      ? "Vegetation returned on this mapped cropland in the 25 Sep 2025 image. Likely seasonal change."
      : harvestPattern
      ? "Dense vegetation across mapped cropland changed to exposed soil. Likely harvest or tillage."
      : cropTransition
      ? `${Math.round(cropFraction * 100)}% overlaps mapped cropland and the colour change is consistent with field work.`
      : fieldLike
      ? "A uniform vegetation-to-soil change is consistent with field work."
      : bright < 0
        ? `The surface darkened by ${Math.abs(bright).toFixed(3)} across ${mappedArea} m². Inspect for paving or surface maintenance.`
      : vegetation <= -0.12
        ? `NDVI fell ${Math.abs(vegetation).toFixed(3)} and brightness rose ${bright.toFixed(3)} across ${mappedArea} m².`
        : `Brightness rose ${bright.toFixed(3)} with an NDBI change of ${signed(swir)} across ${mappedArea} m².`;
    const landNote = land ? ` Mapped cropland overlap: ${Math.round(cropFraction * 100)}%.` : "";
    const explanation = "Mean changes across the polygon: NDVI " + signed(vegetation) + ", NDBI " +
      signed(swir) + ", brightness " + signed(bright) + "." + landNote + " Inspect the imagery for surface changes.";
    const score = Math.min(evidence / tail, 1.75) + Math.log10(Math.min(areaM2, 300_000) / minimumArea) * 0.24 -
      cropFraction * (0.18 + 0.65 * denseBefore);
    patches.push({ score, site: {
      id: "", rank: 0, status: "requires_review", areaM2: mappedArea,
      location: geographic(projectedPoint), projectedPoint, polygons, bounds: boundsOf(polygons),
      measurements: { vegetation, swir, brightness: bright, crop: land ? Math.round(cropFraction * 100) : null,
        signal: seasonal ? "regrowth" : harvestPattern ? "harvest" : cropTransition ? "crop" : fieldLike ? "field" : vegetation <= -0.12 && bright >= 0 ? "clearing" : "surface" },
      priorityReason: reason, evidence: explanation, fieldLike,
    } });
  }
  return patches.sort((a, b) => Number(Boolean(a.site.fieldLike)) - Number(Boolean(b.site.fieldLike)) ||
    b.score - a.score || b.site.areaM2 - a.site.areaM2)
    .map(({site}, i) => ({ ...site, rank: i + 1, id: "CHG-" + String(i + 1).padStart(3, "0") }));
}

function checkReference(reference: Reference, sites: Candidate[]): Validation {
  const [x, y] = reference.position;
  const match = sites.find(site => {
    const [left, bottom, right, top] = site.bounds;
    return x >= left - matchDistance && x <= right + matchDistance &&
      y >= bottom - matchDistance && y <= top + matchDistance && withinDistance(reference.position, site.polygons, matchDistance);
  });
  const flagged = Boolean(match);
  const category = reference.label === "uncertain" ? "Uncertain case"
    : reference.label === "construction_change" ? (flagged ? "Supported detection" : "Missed change")
    : flagged ? "False positive" : "Correctly unchanged";
  return { ...reference, flagged, siteId: match?.id ?? null, category };
}

export function completeRun(dataset: DatasetInfo, patches: Candidate[], references: Reference[], id: string): Run {
  const sites = patches.filter(site => !site.fieldLike);
  return {
    id, datasetKey: dataset.key, createdAt: new Date().toISOString(), sites,
    seasonal: patches.filter(site => site.fieldLike),
    validation: references.map(reference => checkReference(reference, sites)), minimumAreaM2: minimumArea,
    areaM2: Math.round(sites.reduce((sum, site) => sum + site.areaM2, 0) * 100) / 100,
  };
}
