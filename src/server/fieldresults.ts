import { z } from "zod";
import { observations, type Candidate, type FieldResult, type Run } from "../shared/model.js";
import { contains, distanceToLines, projected } from "./geometry.js";

// Reads a filled field_inspection.geojson back in. Only the inspection fields of the pack are read;
// anything else in the file is ignored. A point counts as a visit when visited_utc and observed are set.
// The recorded point (which the officer may move to the GNSS position) is checked against the site polygon.
const text = z.union([z.string(), z.number()]).nullish().transform(v => v === null || v === undefined || v === "" ? null : String(v));
const feature = z.object({
  type: z.literal("Feature"),
  geometry: z.object({ type: z.literal("Point"), coordinates: z.array(z.number()).min(2) }).nullish(),
  properties: z.object({
    point_id: text, site_id: text, visited_utc: text, observed: text, gnss_service: text,
    osnma_authenticated: z.union([z.string(), z.boolean()]).nullish(), horizontal_accuracy_m: text,
    photo_refs: text, inspection_notes: text, data_label: text,
  }).passthrough(),
});
const collection = z.object({ type: z.literal("FeatureCollection"), features: z.array(z.unknown()).max(20000) });

function distanceToSite(site: Candidate, lonLat: number[] | undefined) {
  if (!lonLat) return 0;
  const point = projected([lonLat[0], lonLat[1]]);
  if (contains(point, site.polygons)) return 0;
  return distanceToLines(point, site.polygons.flat());
}

export function parseFieldResults(input: unknown, run: Run) {
  const parsed = collection.safeParse(input);
  if (!parsed.success) throw new Error("Not a GeoJSON FeatureCollection. Choose the filled field_inspection.geojson.");
  const sites = new Map(run.sites.map(site => [site.id, site]));
  const results: FieldResult[] = [];
  let notVisited = 0, invalid = 0;
  const unknownSites = new Set<string>();
  for (const raw of parsed.data.features) {
    const f = feature.safeParse(raw);
    if (!f.success) { invalid++; continue; }
    const p = f.data.properties;
    if (!p.site_id || !p.point_id) { invalid++; continue; }
    const site = sites.get(p.site_id);
    if (!site) { unknownSites.add(p.site_id); continue; }
    if (!p.visited_utc || !p.observed) { notVisited++; continue; }
    const observed = p.observed.trim().toLowerCase().replaceAll(" ", "_");
    const time = new Date(p.visited_utc);
    if (!observations.includes(observed as never) || Number.isNaN(time.getTime())) { invalid++; continue; }
    const osnma = p.osnma_authenticated === true || /^(yes|true|1)$/i.test(String(p.osnma_authenticated ?? "")) ? "yes"
      : p.osnma_authenticated === false || /^(no|false|0)$/i.test(String(p.osnma_authenticated ?? "")) ? "no" : "unknown";
    const accuracy = p.horizontal_accuracy_m === null ? null : Number.parseFloat(p.horizontal_accuracy_m.replace(",", "."));
    results.push({
      pointId: p.point_id.slice(0, 40), siteId: site.id, visitedUtc: time.toISOString(), observed: observed as FieldResult["observed"],
      gnssService: p.gnss_service?.slice(0, 60) ?? null, osnmaAuthenticated: osnma,
      accuracyM: accuracy !== null && Number.isFinite(accuracy) && accuracy >= 0 ? accuracy : null,
      photoRefs: p.photo_refs?.slice(0, 500) ?? null, notes: p.inspection_notes?.slice(0, 2000) ?? null,
      distanceM: Math.round(distanceToSite(site, f.data.geometry?.coordinates)), demo: p.data_label?.toUpperCase() === "DEMO",
    });
  }
  return { results, notVisited, invalid, unknownSites: [...unknownSites] };
}

// One record per point; a newer visit of the same point replaces the older one.
export function mergeFieldResults(existing: FieldResult[], incoming: FieldResult[]) {
  const byPoint = new Map(existing.map(r => [r.pointId, r]));
  for (const r of incoming) {
    const old = byPoint.get(r.pointId);
    if (!old || old.visitedUtc <= r.visitedUtc) byPoint.set(r.pointId, r);
  }
  return [...byPoint.values()].sort((a, b) => a.siteId.localeCompare(b.siteId) || a.pointId.localeCompare(b.pointId));
}
