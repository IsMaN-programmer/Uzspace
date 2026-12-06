import { builtContext, type Candidate, type ChangeType, type Confidence, type SiteMetrics } from "../shared/model.js";
import { HOTSPOT_SITE_M2 } from "./hotspots.js";

// Turns each site's measured metrics into the review-queue text fields and labels.
// Every rule is a fixed, documented threshold; nothing here changes detection or ranking.

const typeLabel: Record<ChangeType, string> = {
  building_footprint: "bright new surface (possible roofs or concrete)",
  paved_surface: "partly bright new surface (possible paving or compacted yard)",
  earthworks: "earthworks / site clearing",
  road: "linear corridor (road or track)",
  other: "mixed surface change",
};

const f2 = (n: number) => (n >= 0 ? "+" : "−") + Math.abs(n).toFixed(2);
const pct = (n: number) => Math.round(n * 100) + "%";
const ha = (m2: number) => (m2 / 10000).toFixed(m2 < 100000 ? 2 : 1) + " ha";
const metres = (m: number) => (m >= 1000 ? (m / 1000).toFixed(1) + " km" : Math.round(m / 10) * 10 + " m");

export function changeType(m: SiteMetrics, areaM2: number): ChangeType {
  // road: thin and long. Principal-axis length >= 200 m, mean width (area/length) <= 30 m
  // (1-3 Sentinel-2 pixels), elongation >= 8.
  if (m.lengthM >= 200 && m.widthM <= 30 && m.lengthM / m.widthM >= 8) return "road";
  // building_footprint: >= 30% of pixels became a bright non-soil surface with clear brightening.
  if (m.structureShare >= 0.3 && m.dVis >= 0.05) return "building_footprint";
  // paved_surface: a smaller but material share of bright non-soil surface.
  if (m.structureShare >= 0.15) return "paved_surface";
  // earthworks: now sparse (NDVI <= 0.3) and soil-like (BSI >= 0.05).
  if (m.ndvi2025 <= 0.3 && m.bsi2025 >= 0.05) return "earthworks";
  return "other";
}

export function confidence(m: SiteMetrics, areaM2: number): Confidence {
  // Doubt from the seasonal test is lifted when radar confirms a structure (penalty not applied).
  const seasonalDoubt = m.seasonalUsed ? (m.seasonalPenaltyApplied ?? m.seasonalPenalty) === 1 : m.agriPenalty === 1;
  if (seasonalDoubt || areaM2 < 2000) return "uncertain";
  // high: change stayed bare through Apr-Jul 2025 (or no seasonal layer contradicts it), shows clear
  // brightening, and has either structure evidence or a substantial footprint.
  const persistent = m.followupUsed ? m.cropCycleShare < 0.2 : m.seasonalUsed ? m.seasonalShare < 0.2 : false;
  if (persistent && m.dVis >= 0.03 && (m.structureShare >= 0.3 || areaM2 >= 50_000 || m.radarConfirmed)) return "high";
  // Independent radar confirmation of a structure plus clear optical brightening.
  if (m.radarConfirmed && m.dVis >= 0.03 && m.structureShare >= 0.15) return "high";
  return "medium";
}

type Driver = { weight: number; text: string };

function drivers(m: SiteMetrics, areaM2: number): Driver[] {
  const w = m.seasonalUsed && m.radarUsed
    ? { struct: 0.25, size: 0.20, bright: 0.10, road: 0.15, persist: 0.15, radar: 0.15 }
    : m.seasonalUsed
    ? { struct: 0.30, size: 0.25, bright: 0.15, road: 0.15, persist: 0.15, radar: 0 }
    : { struct: 0.35, size: 0.25, bright: 0.20, road: 0.20, persist: 0, radar: 0 };
  const list: Driver[] = [
    { weight: w.struct * m.structTerm, text: pct(m.structureShare) + " of the area became a bright non-soil surface" },
    { weight: w.size * m.sizeTerm, text: (areaM2 >= 100_000 ? "large footprint of " : "footprint of ") + ha(areaM2) },
    { weight: w.bright * m.brightTerm, text: "visible reflectance up " + m.dVis.toFixed(3) },
    { weight: w.road * m.roadTerm, text: metres(m.roadDistanceM) + " from a " + (m.roadClass ?? "major") + " road" },
  ];
  if (m.followupUsed) list.push({ weight: w.persist * m.persistTerm, text: pct(1 - m.cropCycleShare) + " did not return to a crop cycle by spring 2026" });
  else if (m.seasonalUsed) list.push({ weight: w.persist * m.persistTerm, text: pct(1 - m.seasonalShare) + " stayed non-vegetated through Apr-Jul 2025" });
  if (m.radarUsed && m.s1VvChange !== null) list.push({ weight: w.radar * m.radarTerm,
    text: "Sentinel-1 radar backscatter up " + m.s1VvChange.toFixed(1) + " dB" + (m.radarConfirmed ? " (consistent with new structures)" : "") });
  return list.filter(d => d.weight > 0.005).sort((a, b) => b.weight - a.weight);
}

export function explain(site: Candidate, total: number, period1: string, period2: string) {
  const m = site.metrics, a = site.areaM2;
  const type = changeType(m, a), conf = confidence(m, a);
  const top = drivers(m, a).slice(0, 3).map(d => d.text);
  const facts: string[] = [];
  if (m.ndvi2023 >= 0.5 && m.ndvi2025 < 0.35) facts.push("expansion into land that was vegetated in 2023 (NDVI " + m.ndvi2023.toFixed(2) + " to " + m.ndvi2025.toFixed(2) + ")");
  if (m.roadDistanceM > 2000) facts.push("over 2 km from trunk/primary/secondary roads");
  if (m.followupUsed && m.clearedShare >= 0.3) facts.push(pct(m.clearedShare) + " was cleared during the 2025 season and still non-vegetated in spring 2026");
  const lowered: string[] = [];
  if (m.radarConfirmed && m.seasonalPenalty) facts.push("green in both springs but radar shows a structure signal, so not treated as farmland");
  if (m.followupUsed && m.seasonalPenaltyApplied) lowered.push(pct(m.cropCycleShare) + " of the area was green in both spring 2025 and spring 2026 (ongoing crop cycle)");
  else if (m.seasonalUsed && m.seasonalPenalty) lowered.push(pct(m.seasonalShare) + " of the area was green earlier in 2025 (possible harvest)");
  if (!m.seasonalUsed && m.agriPenalty) lowered.push("green-to-bare-soil pattern without structure evidence (possible harvest)");
  const priorityReason = "Rank " + site.rank + " of " + total + ": " + ha(a) + " of " + typeLabel[type] + ", " + conf + " confidence. " +
    "Ranked mainly for: " + (top.length ? top.join("; ") : "small change signal") + "." +
    (facts.length ? " Context: " + facts.join("; ") + "." : "") +
    (lowered.length ? " Ranked lower because " + lowered.join("; ") + "." : "");

  const observed: Record<ChangeType, string> = {
    building_footprint: "A large share of pixels turned bright and non-soil-like, consistent with new roofs, concrete or foundations (or dry compacted ground).",
    paved_surface: "Part of the site turned bright and non-soil-like, consistent with paving, compacted yards or access roads.",
    earthworks: "Vegetation or soil replaced by bare, brighter ground, consistent with clearing or grading.",
    road: "Narrow elongated change, consistent with a new or widened road, track or utility corridor.",
    other: "Mixed surface change without a dominant construction signature.",
  };
  const caveats: string[] = [];
  if (m.dVis < 0) caveats.push("surface darkened: possible demolition, regrading, wet soil or shadow, not necessarily a new build");
  if (m.followupUsed && m.cropCycleShare >= 0.5) caveats.push("most of the site was green in both spring 2025 and spring 2026, which matches crop rotation or a paused site rather than lasting construction");
  else if (!m.followupUsed && m.seasonalUsed && m.seasonalShare >= 0.5) caveats.push("much of the site was green in Apr-Jul 2025, so this may be seasonal harvest or very recent clearing");
  if (!m.seasonalUsed && m.agriPenalty) caveats.push("green-to-bare-soil without structure evidence may be seasonal harvest or ploughing");
  if (a > 500_000) caveats.push("very large connected zone that may merge several plots; start with the listed hotspots");
  if (type === "building_footprint" || type === "paved_surface") caveats.push("bright surfaces can also be dry compacted ground, greenhouse film or stored materials");
  if (!caveats.length) caveats.push("physical change only; confirm with high-resolution imagery or a site visit");
  const evidence = "Sentinel-2 L2A " + period1 + " vs " + period2 + (m.seasonalUsed ? " plus clear Apr-Jul 2025 scenes (avg " + m.seasonalObsMean.toFixed(0) + " looks per pixel)" : "") +
    (m.followupUsed ? " and Apr-Jul 2026 follow-up scenes" : "") + ". " +
    "Mean NDVI " + m.ndvi2023.toFixed(2) + " to " + m.ndvi2025.toFixed(2) + ", NDBI change " + f2(m.ndbiChange) +
    ", visible reflectance change " + f2(m.dVis) + ", BSI 2025 " + m.bsi2025.toFixed(2) +
    (m.seasonalUsed && m.seasonalMaxNdvi !== null ? ", Apr-Jul 2025 max NDVI " + m.seasonalMaxNdvi.toFixed(2) : "") +
    (m.followupUsed && m.followupMaxNdvi !== null ? ", Apr-Jul 2026 max NDVI " + m.followupMaxNdvi.toFixed(2) : "") +
    (m.radarUsed && m.s1VvChange !== null ? ", Sentinel-1 VV change " + f2(m.s1VvChange).replace("+", "+") + " dB" +
      (m.s1VhChange !== null ? " (VH " + f2(m.s1VhChange) + " dB)" : "") : "") + ". " +
    observed[type] + (m.radarConfirmed ? " Radar backscatter rose, which supports new vertical structures." :
      m.radarUsed && m.s1VvChange !== null && m.s1VvChange <= -2 ? " Radar backscatter fell, as after smoothing (paving, grading) or vegetation loss." : "") +
    builtText(m) + hotspotText(site) + " Caveat: " + caveats.slice(0, 2).join("; ") + ".";

  return { priorityReason, evidence, changeType: type, confidence: conf, sensorsUsed: m.radarUsed ? "S2+S1" as const : "S2" as const };
}

function hotspotText(site: Candidate) {
  const spots = site.hotspots ?? [], m = site.metrics;
  if (!spots.length) return site.areaM2 >= HOTSPOT_SITE_M2 && ((m.seasonalUsed && m.followupUsed) || m.radarUsed)
    ? " No review hotspot: no part of the site has two agreeing construction signals." : "";
  const top = spots[0];
  return " Inspect first: " + spots.length + " hotspot" + (spots.length > 1 ? "s" : "") + " (review_hotspots.csv); #1 is " +
    (top.areaM2 / 10000).toFixed(2) + " ha at " + top.location[1].toFixed(5) + ", " + top.location[0].toFixed(5) +
    (top.signals ? " (" + top.signals + ")" : "") + ".";
}

// Context only (Copernicus GHSL 2018): where the change happened relative to what was already built.
function builtText(m: SiteMetrics) {
  if (!m.builtUsed || m.builtShare2018 == null) return "";
  const pct = Math.round(m.builtShare2018 * 100) + "%";
  return " Context (GHSL 2018 built-up): " + pct + " of the site was already built-up in 2018, " + {
    expansion: "so this is expansion onto land that was not built-up.",
    edge: "so it is on the edge of an existing built-up area.",
    infill: "so this is infill or redevelopment inside an existing built-up area.",
  }[builtContext(m.builtShare2018)];
}
