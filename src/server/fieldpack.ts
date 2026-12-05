import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Candidate, DatasetInfo, Position, Run } from "../shared/model.js";
import { readRaster, sources } from "./dataset.js";
import { renderCrop } from "./preview.js";

// Field inspection pack for the top of the review queue (optional extension of the brief).
// Officers visiting requires_review sites can navigate with any GNSS receiver or phone and record
// verifiable evidence; the brief recommends Galileo Open Service, Galileo HAS (< 20 cm via E6-B or
// NTRIP) and Galileo OSNMA (authenticated position and time). EGNOS does not cover Uzbekistan.
// LandWatch does not verify OSNMA itself: the form records what the receiver reports.
//   field_inspection.gpx      waypoints for each site and its review hotspots
//   field_inspection.geojson  the same points with empty inspection fields (QField, QGIS, Mergin Maps)
//   field_checklist.html      printable sheet: images, coordinates, reasons and a paper form
// Status stays requires_review: a field visit documents what is on the ground, it does not decide legality.
export const FIELD_TOP = Number(process.env.LANDWATCH_FIELD_TOP ?? 50);

const escapeXml = (text: string) => text.replace(/[<>&"']/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]!);
const ha = (m2: number) => (m2 / 10000).toFixed(2) + " ha";
const label = (text: string) => text.replaceAll("_", " ");

type Waypoint = { id: string; site: Candidate; kind: "site" | "hotspot"; hotspot?: number; position: Position; note: string };

function waypoints(sites: Candidate[]): Waypoint[] {
  return sites.flatMap(site => [
    { id: site.id, site, kind: "site" as const, position: site.location,
      note: "Rank " + site.rank + ", " + ha(site.areaM2) + ", " + label(site.changeType) + ", " + site.confidence + " confidence" },
    ...(site.hotspots ?? []).map(h => ({ id: site.id + "-H" + h.rank, site, kind: "hotspot" as const, hotspot: h.rank, position: h.location,
      note: "Hotspot " + h.rank + " of " + site.id + ": " + ha(h.areaM2) + (h.signals ? " (" + h.signals + ")" : "") })),
  ]);
}

function gpx(points: Waypoint[], dataset: DatasetInfo) {
  const body = points.map(p =>
    `  <wpt lat="${p.position[1].toFixed(7)}" lon="${p.position[0].toFixed(7)}">\n` +
    `    <name>${escapeXml(p.id)}</name>\n` +
    `    <desc>${escapeXml(p.note + ". Status: requires_review. " + p.site.priorityReason)}</desc>\n` +
    `    <type>${p.kind === "site" ? "Candidate site" : "Review hotspot"}</type>\n` +
    `  </wpt>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<gpx version="1.1" creator="LandWatch" xmlns="http://www.topografix.com/GPX/1/1">\n` +
    `  <metadata><name>LandWatch field inspection, ${escapeXml(dataset.name)}</name>` +
    `<desc>Construction change review queue, ${dataset.beforeDate} to ${dataset.afterDate}. Every site requires review; ` +
    `satellite change does not establish whether construction is permitted.</desc></metadata>\n${body}\n</gpx>\n`;
}

function form(points: Waypoint[], dataset: DatasetInfo) {
  return {
    type: "FeatureCollection",
    features: points.map(p => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [Number(p.position[0].toFixed(7)), Number(p.position[1].toFixed(7))] },
      properties: {
        point_id: p.id, site_id: p.site.id, kind: p.kind, hotspot: p.hotspot ?? null, priority_rank: p.site.rank,
        area_m2: p.site.areaM2, change_type: p.site.changeType, confidence: p.site.confidence,
        period_1: dataset.beforeDate, period_2: dataset.afterDate, status: "requires_review", note: p.note,
        // Filled in on site:
        visited_utc: null, observed: null, // construction_visible | earthworks_only | no_construction_visible | no_access | other
        gnss_service: null, // Galileo HAS | Galileo OS | other
        osnma_authenticated: null, horizontal_accuracy_m: null, photo_refs: null, inspection_notes: null,
      },
    })),
  };
}

function checklist(sites: Candidate[], dataset: DatasetInfo, images: Map<string, { before: string; after: string; svg: string; width: number; height: number }>) {
  const cards = sites.map(site => {
    const img = images.get(site.id)!;
    const frame = (src: string, caption: string) =>
      `<figure><svg viewBox="0 0 ${img.width} ${img.height}"><image href="${src}" width="${img.width}" height="${img.height}" ` +
      `preserveAspectRatio="none" style="image-rendering:pixelated"/>${img.svg}</svg><figcaption>${caption}</figcaption></figure>`;
    const hotspots = (site.hotspots ?? []).map(h => `<li>${site.id}-H${h.rank}: ${ha(h.areaM2)} at ${h.location[1].toFixed(6)}, ` +
      `${h.location[0].toFixed(6)}${h.signals ? " (" + escapeXml(h.signals) + ")" : ""}</li>`).join("");
    return `<section class="card">
  <header><h2>#${site.rank} ${site.id}</h2><span class="status">Requires review</span></header>
  <div class="grid">
    <div class="images">${frame(img.before, "Before " + dataset.beforeDate)}${frame(img.after, "After " + dataset.afterDate)}</div>
    <dl>
      <dt>Point</dt><dd><b>${site.location[1].toFixed(6)}, ${site.location[0].toFixed(6)}</b> (WGS 84)</dd>
      <dt>Area</dt><dd>${site.areaM2.toLocaleString("en-US")} m² (${ha(site.areaM2)})</dd>
      <dt>Change type</dt><dd>${label(site.changeType)}, ${site.confidence} confidence, ${site.sensorsUsed}</dd>
      <dt>Why ranked</dt><dd>${escapeXml(site.priorityReason)}</dd>
    </dl>
  </div>
  ${hotspots ? `<p class="hot"><b>Inspect first:</b></p><ul class="hot">${hotspots}</ul>` : ""}
  <table class="form"><tr><td>Visited (UTC)</td><td></td><td>GNSS service</td><td>☐ Galileo HAS ☐ Galileo OS ☐ other</td></tr>
    <tr><td>OSNMA authenticated</td><td>☐ yes ☐ no ☐ unknown</td><td>Horizontal accuracy</td><td>______ m</td></tr>
    <tr><td>Observed</td><td colspan="3">☐ construction visible ☐ earthworks only ☐ no construction visible ☐ no access ☐ other</td></tr>
    <tr><td>Photos</td><td colspan="3"></td></tr><tr><td>Notes</td><td colspan="3" class="tall"></td></tr></table>
</section>`;
  }).join("\n");
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>LandWatch field checklist, ${escapeXml(dataset.name)}</title>
<style>
body { font: 12px/1.4 system-ui, sans-serif; color: #17263a; margin: 18px; }
h1 { font-size: 19px; margin: 0 0 4px; } h2 { font-size: 15px; margin: 0; }
.intro { border: 1px solid #c3d0e4; border-radius: 6px; padding: 8px 12px; margin: 10px 0 14px; background: #f5f8fc; }
.intro p { margin: 4px 0; }
.card { border: 1px solid #b9c7d9; border-radius: 6px; padding: 10px 12px; margin: 0 0 12px; break-inside: avoid; }
.card header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px; }
.status { background: #fff1c7; border: 1px solid #e0b850; border-radius: 4px; padding: 1px 7px; font-weight: 600; font-size: 11px; }
.grid { display: grid; grid-template-columns: 310px 1fr; gap: 12px; }
.images { display: flex; gap: 8px; } figure { margin: 0; width: 150px; } figure svg { width: 150px; height: 150px; display: block; border: 1px solid #c3d0e4; }
figcaption { font-size: 10.5px; color: #55677e; text-align: center; }
dl { margin: 0; display: grid; grid-template-columns: 82px 1fr; gap: 3px 8px; } dt { color: #55677e; } dd { margin: 0; }
p.hot { margin: 6px 0 2px; } ul.hot { margin: 0 0 4px 18px; padding: 0; }
table.form { width: 100%; border-collapse: collapse; margin-top: 6px; } .form td { border: 1px solid #c3d0e4; padding: 4px 6px; height: 16px; }
.form td:nth-child(odd) { width: 120px; color: #55677e; } .form td.tall { height: 34px; }
@media print { body { margin: 8mm; } .card { page-break-inside: avoid; } }
</style></head><body>
<h1>LandWatch field checklist: top ${sites.length} candidate sites</h1>
<div>${escapeXml(dataset.name)} · Sentinel-2 ${dataset.beforeDate} vs ${dataset.afterDate} · generated from the review queue</div>
<div class="intro">
<p><b>Every site has status requires_review.</b> Satellite imagery shows physical surface change only. A visit documents what is on the ground; it does not decide whether construction is permitted. Record physical observations only: no names, owners or people.</p>
<p><b>Positioning:</b> load <code>field_inspection.gpx</code> (any GNSS receiver or phone) or <code>field_inspection.geojson</code> (QField, QGIS, Mergin Maps; the inspection fields are already in the file). Galileo High Accuracy Service (under 20 cm, via E6-B or NTRIP) and Galileo OSNMA (authenticated position and time) make the visit record verifiable; note on the form what the receiver reports. EGNOS does not cover Uzbekistan.</p>
<p>Outline: candidate site (cyan); dots: review hotspots inside large sites. Images are 10 m Sentinel-2 pixels.</p>
</div>
${cards}
</body></html>
`;
}

export async function writeFieldPack(folder: string, dataset: DatasetInfo, run: Run, top = FIELD_TOP) {
  const sites = [...run.sites].sort((a, b) => a.rank - b.rank).slice(0, top);
  const points = waypoints(sites);
  const [before, after] = await Promise.all([
    readRaster(join(dataset.path, sources.before), 6, dataset.grid),
    readRaster(join(dataset.path, sources.after), 6, dataset.grid),
  ]);
  const { grid } = dataset, images = new Map<string, { before: string; after: string; svg: string; width: number; height: number }>();
  for (const site of sites) {
    const [x0, y0, x1, y1] = site.bounds;
    const size = Math.max(x1 - x0, y1 - y0), pad = Math.max(150, size * 0.35);
    const span = size + 2 * pad, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const pixels = Math.ceil(span / grid.pixel), step = Math.max(1, Math.ceil(pixels / 160)), n = Math.ceil(pixels / step);
    const c0 = Math.floor((cx - span / 2 - grid.west) / grid.pixel), r0 = Math.floor((grid.north - (cy + span / 2)) / grid.pixel);
    const toPx = ([x, y]: Position) => [((x - grid.west) / grid.pixel - c0) / step, ((grid.north - y) / grid.pixel - r0) / step];
    const path = site.polygons.map(polygon => polygon.map(ring =>
      "M" + ring.map(p => toPx(p).map(v => v.toFixed(2)).join(" ")).join("L") + "Z").join("")).join("");
    const dots = (site.hotspots ?? []).map(h => {
      const [x, y] = toPx(h.projected);
      return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(n / 22).toFixed(1)}" fill="#ff7a45" stroke="#fff" stroke-width="${(n / 110).toFixed(2)}"/>` +
        `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-size="${(n / 16).toFixed(1)}" font-weight="700" fill="#fff" ` +
        `text-anchor="middle" dominant-baseline="central" font-family="sans-serif">${h.rank}</text>`;
    }).join("");
    const svg = `<path d="${path}" fill="none" stroke="#102a43" stroke-width="${(n / 45).toFixed(2)}" fill-rule="evenodd"/>` +
      `<path d="${path}" fill="none" stroke="#63e6ff" stroke-width="${(n / 90).toFixed(2)}" fill-rule="evenodd"/>${dots}`;
    const uri = (png: Buffer) => "data:image/png;base64," + png.toString("base64");
    images.set(site.id, { before: uri(renderCrop(before, grid, "true", c0, r0, n, n, step)),
      after: uri(renderCrop(after, grid, "true", c0, r0, n, n, step)), svg, width: n, height: n });
  }
  await mkdir(folder, { recursive: true });
  await Promise.all([
    writeFile(join(folder, "field_inspection.gpx"), gpx(points, dataset), "utf8"),
    writeFile(join(folder, "field_inspection.geojson"), JSON.stringify(form(points, dataset), null, 1) + "\n", "utf8"),
    writeFile(join(folder, "field_checklist.html"), checklist(sites, dataset, images), "utf8"),
  ]);
  return { sites: sites.length, waypoints: points.length };
}

