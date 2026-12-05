import type { Hotspot, Position } from "../shared/model.js";
import type { Radar, Seasonal } from "./seasonal.js";

// Review hotspots inside large sites. A large connected change zone (for example the 716 ha New
// Tashkent core) is one site by the brief's 8-connected rule, but an officer needs to know where to
// start. Inside such a site, a pixel is a hotspot pixel when at least two independent signals agree
// (or the only one available, without the extra layers):
//   - optical: it turned into a bright non-soil surface (the structure attribute),
//   - time: it did not return to a crop cycle by spring 2026 (not green in both springs),
//   - radar: Sentinel-1 VV rose by at least +2 dB.
// Hotspot pixels are grouped 8-connected; groups of at least HOTSPOT_MIN_PX are ranked by
// pixels x mean number of agreeing signals, and the best HOTSPOT_MAX are kept. Hotspots never change
// the site polygon, its area or the detection; they are guidance within a site.
export const HOTSPOT_SITE_M2 = 100_000;   // sites of 10 ha or more get hotspots
const HOTSPOT_MIN_PX = 5;                 // 500 m2, half the MMU
const HOTSPOT_MAX = 5;
const GREEN = 5000, MIN_OBS = 2, NODATA = -32768, RADAR_RISE = 200;  // NDVI x1e4, dB x100

export function findHotspots(cells: Int32Array, width: number, structure: Uint8Array, seasonal: Seasonal | null,
    followup: Seasonal | null, radar: Radar | null, world: (column: number, row: number) => Position,
    lonLat: (point: Position) => Position): Hotspot[] {
  const timeAvailable = Boolean(seasonal && followup), radarAvailable = Boolean(radar);
  const need = 1 + Number(timeAvailable) + Number(radarAvailable) >= 2 ? 2 : 1;
  const evidence = new Map<number, { structure: number; persist: number | null; rise: number | null; vv: number | null }>();
  for (const p of cells) {
    let persist: number | null = null, rise: number | null = null, vv: number | null = null;
    if (seasonal && followup && seasonal.observations[p] >= MIN_OBS && followup.observations[p] >= MIN_OBS &&
        seasonal.maxNdvi[p] !== NODATA && followup.maxNdvi[p] !== NODATA) {
      persist = seasonal.maxNdvi[p] >= GREEN && followup.maxNdvi[p] >= GREEN ? 0 : 1;
    }
    if (radar && radar.tracks[p] > 0 && radar.vv[p] !== NODATA) { vv = radar.vv[p] / 100; rise = radar.vv[p] >= RADAR_RISE ? 1 : 0; }
    const score = structure[p] + (persist ?? 0) + (rise ?? 0);
    if (score >= need) evidence.set(p, { structure: structure[p], persist, rise, vv });
  }
  const seen = new Set<number>(), groups: { pixels: number[]; weight: number }[] = [];
  for (const start of evidence.keys()) {
    if (seen.has(start)) continue;
    const pixels = [start];
    seen.add(start);
    for (let i = 0; i < pixels.length; i++) {
      const p = pixels[i], c = p % width, r = (p - c) / width;
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        if (!dr && !dc) continue;
        const cc = c + dc;
        if (cc < 0 || cc >= width) continue;
        const q = (r + dr) * width + cc;
        if (q >= 0 && evidence.has(q) && !seen.has(q)) { seen.add(q); pixels.push(q); }
      }
    }
    if (pixels.length < HOTSPOT_MIN_PX) continue;
    let signals = 0;
    for (const p of pixels) { const e = evidence.get(p)!; signals += e.structure + (e.persist ?? 0) + (e.rise ?? 0); }
    groups.push({ pixels, weight: signals });   // = pixels x mean agreeing signals
  }
  groups.sort((a, b) => b.weight - a.weight);
  return groups.slice(0, HOTSPOT_MAX).map(({ pixels }, i) => {
    let sc = 0, sr = 0, structureCount = 0, persistSeen = 0, persistCount = 0;
    const vvs: number[] = [];
    for (const p of pixels) {
      const c = p % width, r = (p - c) / width, e = evidence.get(p)!;
      sc += c + 0.5; sr += r + 0.5; structureCount += e.structure;
      if (e.persist !== null) { persistSeen++; persistCount += e.persist; }
      if (e.vv !== null) vvs.push(e.vv);
    }
    // Representative point: centre of the member pixel nearest the group centroid (inside the site).
    const mc = sc / pixels.length, mr = sr / pixels.length;
    let best = pixels[0], bestDistance = Infinity;
    for (const p of pixels) {
      const c = p % width, r = (p - c) / width, d = (c + 0.5 - mc) ** 2 + (r + 0.5 - mr) ** 2;
      if (d < bestDistance) { bestDistance = d; best = p; }
    }
    const projected = world(best % width + 0.5, Math.floor(best / width) + 0.5);
    vvs.sort((a, b) => a - b);
    const radarVv = vvs.length ? (vvs.length % 2 ? vvs[vvs.length >> 1] : (vvs[(vvs.length >> 1) - 1] + vvs[vvs.length >> 1]) / 2) : null;
    const structureShare = structureCount / pixels.length;
    const persistentShare = persistSeen ? persistCount / persistSeen : null;
    const parts: string[] = [];
    if (structureShare > 0) parts.push(Math.round(structureShare * 100) + "% bright non-soil surface");
    if (persistentShare !== null) parts.push(Math.round(persistentShare * 100) + "% not in a crop cycle by 2026");
    if (radarVv !== null) parts.push("radar " + (radarVv >= 0 ? "+" : "") + radarVv.toFixed(1) + " dB");
    return { rank: i + 1, location: lonLat(projected), projected, areaM2: pixels.length * 100, pixels: pixels.length,
      structureShare, persistentShare, radarVv, signals: parts.join(", ") };
  });
}
