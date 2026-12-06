// Checks on the committed submission files in outputs/. No data pack needed, so they run in CI.
// Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const OUT = process.env.LANDWATCH_OUTPUTS ?? "outputs";

// Template headers and rows from 05_templates/ of the data pack (copied here because the pack is not in git).
const QUEUE_COLUMNS = ["site_id", "lat", "lon", "area_m2", "period_1", "period_2", "priority_rank", "priority_reason", "status", "evidence_note"];
const SUMMARY_METRICS = ["candidate_change_sites_count", "candidate_change_total_area_m2", "candidate_change_total_area_ha",
  "diag_supported_detections", "diag_false_positives", "diag_missed_changes", "diag_correctly_unchanged", "diag_uncertain_cases"];
const CATEGORIES = ["Supported detection", "False positive", "Missed change", "Correctly unchanged", "Uncertain case"];
const PERIOD_1 = "2023-08-17", PERIOD_2 = "2025-08-16", MMU_M2 = 1000;
// Pilot area extent in WGS 84 (01_aoi/pilot_boundary.gpkg, rounded outwards).
const AOI = { minLon: 69.33, maxLon: 69.63, minLat: 41.13, maxLat: 41.38 };

function parseCsv(text) {
  const rows = []; let row = [], field = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += c;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows;
}
function readCsv(name) {
  const [header, ...rows] = parseCsv(readFileSync(join(OUT, name), "utf8"));
  rows.forEach((r, i) => assert.equal(r.length, header.length, `${name} row ${i + 2} has ${r.length} fields, header has ${header.length}`));
  return { header, rows: rows.map(r => Object.fromEntries(header.map((h, i) => [h, r[i]]))) };
}

const queue = readCsv("review_queue.csv");
const sites = new Map(queue.rows.map(r => [r.site_id, r]));

test("all submission files exist", () => {
  for (const f of ["summary_metrics.csv", "review_queue.csv", "review_queue.geojson", "candidate_sites.gpkg", "validation_results.csv"]) {
    assert.ok(existsSync(join(OUT, f)), `missing outputs/${f}`);
  }
});

test("review_queue.csv follows the template and the MMU", () => {
  assert.deepEqual(queue.header.slice(0, QUEUE_COLUMNS.length), QUEUE_COLUMNS, "template columns must come first, in order");
  assert.ok(queue.rows.length > 0);
  assert.equal(sites.size, queue.rows.length, "site_id must be unique");
  const ranks = queue.rows.map(r => Number(r.priority_rank)).sort((a, b) => a - b);
  ranks.forEach((rank, i) => assert.equal(rank, i + 1, "priority_rank must run 1..N without gaps"));
  for (const r of queue.rows) {
    assert.match(r.site_id, /^CHG-\d{3,}$/);
    assert.equal(r.period_1, PERIOD_1); assert.equal(r.period_2, PERIOD_2);
    assert.ok(Number(r.area_m2) >= MMU_M2, `${r.site_id} is below the MMU`);
    const lat = Number(r.lat), lon = Number(r.lon);
    assert.ok(lat > AOI.minLat && lat < AOI.maxLat && lon > AOI.minLon && lon < AOI.maxLon, `${r.site_id} point outside the pilot area`);
    assert.ok(r.priority_reason.length > 20 && r.evidence_note.length > 20, `${r.site_id} needs a reason and an evidence note`);
  }
});

test("every alert has status requires_review", () => {
  for (const r of queue.rows) assert.equal(r.status, "requires_review", r.site_id);
});

test("no output uses the words illegal or unpermitted", () => {
  const files = readdirSync(OUT, { recursive: true }).map(String).filter(f => /\.(csv|geojson|gpx|html)$/.test(f));
  assert.ok(files.length >= 5);
  for (const f of files) {
    const hit = readFileSync(join(OUT, f), "utf8").match(/illegal|unpermitted|un-permitted|unauthori[sz]ed/i);
    assert.equal(hit, null, `outputs/${f} contains "${hit?.[0]}"`);
  }
});

test("no column identifies people or owners", () => {
  for (const f of readdirSync(OUT).filter(f => f.endsWith(".csv"))) {
    for (const column of readCsv(f).header) assert.doesNotMatch(column, /owner|name|person|cadastr|passport|phone/i, `outputs/${f}: ${column}`);
  }
});

test("summary_metrics.csv follows the template and matches the queue and validation files", () => {
  const summary = readCsv("summary_metrics.csv");
  assert.deepEqual(summary.header, ["metric", "value", "unit", "notes"]);
  assert.deepEqual(summary.rows.slice(0, SUMMARY_METRICS.length).map(r => r.metric), SUMMARY_METRICS, "template rows first, in order");
  const value = Object.fromEntries(summary.rows.map(r => [r.metric, Number(r.value)]));
  assert.equal(value.candidate_change_sites_count, queue.rows.length);
  const area = queue.rows.reduce((s, r) => s + Number(r.area_m2), 0);
  assert.ok(Math.abs(value.candidate_change_total_area_m2 - area) < 1, "total area = sum of site areas");
  assert.ok(Math.abs(value.candidate_change_total_area_ha - value.candidate_change_total_area_m2 / 10000) < 1e-3);
  const validation = readCsv("validation_results.csv").rows;
  const count = c => validation.filter(r => r.category === c).length;
  assert.equal(value.diag_supported_detections, count("Supported detection"));
  assert.equal(value.diag_false_positives, count("False positive"));
  assert.equal(value.diag_missed_changes, count("Missed change"));
  assert.equal(value.diag_correctly_unchanged, count("Correctly unchanged"));
  assert.equal(value.diag_uncertain_cases, count("Uncertain case"));
});

test("validation_results.csv: 26 points in 5 exclusive categories, consistent with labels and sites", () => {
  const { header, rows } = readCsv("validation_results.csv");
  assert.deepEqual(header.slice(0, 4), ["point_id", "suggested_label", "model_output", "category"]);
  assert.equal(rows.length, 26);
  assert.equal(new Set(rows.map(r => r.point_id)).size, 26);
  assert.equal(CATEGORIES.reduce((n, c) => n + rows.filter(r => r.category === c).length, 0), 26);
  for (const r of rows) {
    const flagged = r.model_output === "requires_review";
    assert.ok(flagged || r.model_output === "not_flagged", r.point_id);
    const expected = r.suggested_label === "uncertain" ? "Uncertain case"
      : r.suggested_label === "construction_change" ? (flagged ? "Supported detection" : "Missed change")
      : (flagged ? "False positive" : "Correctly unchanged");
    assert.equal(r.category, expected, r.point_id);
    if (flagged) {
      assert.ok(sites.has(r.site_id), `${r.point_id} points to unknown ${r.site_id}`);
      assert.ok(Number(r.distance_to_nearest_site_m) <= 10, `${r.point_id} flagged but more than 10 m from its site`);
    } else assert.ok(Number(r.distance_to_nearest_site_m) > 10, `${r.point_id} not flagged but within 10 m of a site`);
  }
});

test("review_queue.geojson matches the CSV queue", () => {
  const geo = JSON.parse(readFileSync(join(OUT, "review_queue.geojson"), "utf8"));
  assert.equal(geo.type, "FeatureCollection");
  assert.equal(geo.features.length, queue.rows.length);
  for (const f of geo.features) {
    const p = f.properties, r = sites.get(p.site_id);
    assert.ok(r, `${p.site_id} not in the CSV`);
    assert.equal(String(p.priority_rank), r.priority_rank); assert.equal(Number(p.area_m2), Number(r.area_m2));
    assert.equal(p.status, "requires_review");
    assert.ok(["Polygon", "MultiPolygon"].includes(f.geometry.type), p.site_id);
  }
});

// Minimal GeoPackage polygon reader: strips the GPKG header and sums shoelace areas of WKB (Multi)Polygons.
function wkbArea(blob) {
  const buf = Buffer.from(blob);
  const env = [0, 32, 48, 48, 64][(buf[3] >> 1) & 7];
  let o = 8 + env;
  function polygonArea() {
    const le = buf[o] === 1; o += 1;
    const u32 = () => { const v = le ? buf.readUInt32LE(o) : buf.readUInt32BE(o); o += 4; return v; };
    const f64 = () => { const v = le ? buf.readDoubleLE(o) : buf.readDoubleBE(o); o += 8; return v; };
    const type = u32() % 1000;
    if (type === 6) { let s = 0; for (let n = u32(), i = 0; i < n; i++) s += polygonArea(); return s; }
    assert.equal(type, 3, "expected Polygon or MultiPolygon");
    let area = 0;
    for (let rings = u32(), k = 0; k < rings; k++) {
      const pts = Array.from({ length: u32() }, () => [f64(), f64()]);
      assert.ok(pts.length >= 4, "ring needs at least 4 points");
      assert.deepEqual(pts[0], pts.at(-1), "ring must be closed");
      let s = 0;
      for (let i = 0; i + 1 < pts.length; i++) s += pts[i][0] * pts[i + 1][1] - pts[i + 1][0] * pts[i][1];
      area += k === 0 ? Math.abs(s) / 2 : -Math.abs(s) / 2;
    }
    return area;
  }
  return polygonArea();
}

test("candidate_sites.gpkg: EPSG:32642, same sites, areas match the polygons", () => {
  const db = new DatabaseSync(join(OUT, "candidate_sites.gpkg"), { readOnly: true });
  try {
    const [{ table_name: table, column_name: column, srs_id: srs }] = db.prepare("SELECT table_name, column_name, srs_id FROM gpkg_geometry_columns").all();
    assert.equal(srs, 32642);
    const rows = db.prepare(`SELECT site_id, area_m2, status, ${column} AS geom FROM "${table}"`).all();
    assert.equal(rows.length, queue.rows.length);
    for (const r of rows) {
      assert.ok(sites.has(r.site_id), r.site_id);
      assert.equal(r.status, "requires_review");
      const area = wkbArea(r.geom);
      assert.ok(Math.abs(area - Number(r.area_m2)) <= 1, `${r.site_id}: polygon area ${area.toFixed(1)} vs area_m2 ${r.area_m2}`);
    }
  } finally { db.close(); }
});

test("review_hotspots.csv: only large sites, at most 5 each, consistent with the queue", { skip: !existsSync(join(OUT, "review_hotspots.csv")) }, () => {
  const { rows } = readCsv("review_hotspots.csv");
  const perSite = new Map();
  for (const h of rows) {
    const s = sites.get(h.site_id);
    assert.ok(s, `${h.site_id} not in the queue`);
    assert.equal(h.site_rank, s.priority_rank);
    assert.ok(Number(s.area_m2) >= 100000, `${h.site_id} is smaller than 10 ha`);
    assert.ok(Number(h.area_m2) >= 500);
    perSite.set(h.site_id, (perSite.get(h.site_id) ?? 0) + 1);
  }
  for (const [id, n] of perSite) {
    assert.ok(n <= 5, `${id} has ${n} hotspots`);
    assert.equal(Number(sites.get(id).hotspot_count), n);
  }
});

test("approval check uses SYNTHETIC records only and never changes the status", { skip: !existsSync(join(OUT, "approval_matching_SYNTHETIC.csv")) }, () => {
  const { rows } = readCsv("approval_matching_SYNTHETIC.csv");
  assert.equal(rows.length, queue.rows.length);
  for (const r of rows) {
    assert.equal(r.data_label, "SYNTHETIC");
    assert.equal(r.status, "requires_review");
    assert.ok(["covered", "partial", "outside_period", "none"].includes(r.synthetic_match), r.site_id);
    assert.match(r.note, /SYNTHETIC/);
  }
});

test("field pack: top sites as GPX waypoints and a GeoJSON form, all requires_review", { skip: !existsSync(join(OUT, "field_pack")) }, () => {
  const form = JSON.parse(readFileSync(join(OUT, "field_pack", "field_inspection.geojson"), "utf8"));
  const gpx = readFileSync(join(OUT, "field_pack", "field_inspection.gpx"), "utf8");
  const html = readFileSync(join(OUT, "field_pack", "field_checklist.html"), "utf8");
  const points = form.features.map(f => f.properties);
  const siteIds = [...new Set(points.filter(p => p.kind === "site").map(p => p.site_id))];
  assert.ok(siteIds.length > 0);
  const top = queue.rows.map(r => r).sort((a, b) => a.priority_rank - b.priority_rank).slice(0, siteIds.length).map(r => r.site_id);
  assert.deepEqual([...siteIds].sort(), [...top].sort(), "the pack holds the top of the queue");
  assert.equal((gpx.match(/<wpt /g) ?? []).length, points.length, "one GPX waypoint per form point");
  for (const p of points) {
    assert.equal(p.status, "requires_review");
    assert.ok(sites.has(p.site_id));
    for (const field of ["visited_utc", "observed", "gnss_service", "osnma_authenticated", "horizontal_accuracy_m", "inspection_notes"]) {
      assert.ok(field in p, `form field ${field} missing`); assert.equal(p[field], null);
    }
  }
  for (const id of siteIds) assert.ok(html.includes(`${id}</h2>`), `${id} missing from the checklist`);
});

test("GHSL 2018 context is a share with a matching class, never part of the status", { skip: !queue.header.includes("built_context") }, () => {
  for (const r of queue.rows) {
    if (r.built_context === "") { assert.equal(r.built_2018_share, ""); continue; }
    const share = Number(r.built_2018_share);
    assert.ok(share >= 0 && share <= 1, r.site_id);
    assert.equal(r.built_context, share >= 0.5 ? "infill" : share >= 0.1 ? "edge" : "expansion", r.site_id);
    assert.equal(r.status, "requires_review");
  }
});

test("imported field results keep requires_review and point to known sites", { skip: !existsSync(join(OUT, "field_results.csv")) }, () => {
  const { rows } = readCsv("field_results.csv");
  for (const r of rows) {
    assert.ok(sites.has(r.site_id), r.site_id);
    assert.equal(r.status, "requires_review");
    assert.ok(["construction_visible", "earthworks_only", "no_construction_visible", "no_access", "other"].includes(r.observed));
  }
});
