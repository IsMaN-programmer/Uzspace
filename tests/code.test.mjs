// Unit checks on the built code (run npm run build first). Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { areaOf, separateTouchingRings } from "../dist/server/geometry.js";
import { findHotspots } from "../dist/server/hotspots.js";
import { approvalLabels, approvalText, latestVisits } from "../dist/shared/model.js";
import { lonLat } from "../dist/server/geometry.js";
import { mergeFieldResults, parseFieldResults } from "../dist/server/fieldresults.js";

const FORBIDDEN = /illegal|unpermitted|un-permitted|unauthori[sz]ed/i;
const stripComments = source => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

test("UI and generated text never use the words illegal or unpermitted", () => {
  const files = [
    ...readdirSync("src/web").filter(f => /\.(tsx?|css|html)$/.test(f)).map(f => join("src/web", f)),
    "src/shared/model.ts", "src/server/explain.ts", "src/server/export.ts", "src/server/geopackage.ts", "index.html",
  ];
  for (const file of files) {
    let source;
    try { source = readFileSync(file, "utf8"); } catch { continue; }
    const hit = stripComments(source).match(FORBIDDEN);
    assert.equal(hit, null, `${file} contains "${hit?.[0]}" outside comments`);
  }
});

test("approval texts are labelled SYNTHETIC and never claim a legal status", () => {
  for (const match of ["covered", "partial", "outside_period", "none"]) {
    const text = approvalText({ match, share: 0.5, ids: ["SYN-0001"] });
    assert.match(text, /SYNTHETIC/); assert.doesNotMatch(text, FORBIDDEN);
    assert.match(approvalLabels[match], /SYNTHETIC/);
  }
});

test("areaOf: square with a hole", () => {
  const shell = [[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]];
  const hole = [[40, 40], [40, 60], [60, 60], [60, 40], [40, 40]];
  assert.equal(Math.round(areaOf([[shell, hole]])), 10000 - 400);
});

test("separateTouchingRings keeps the area and removes the shared vertex", () => {
  // A hole touching the shell at (0, 50): invalid as OGC geometry until separated.
  const shell = [[0, 0], [100, 0], [100, 100], [0, 100], [0, 50], [0, 0]];
  const hole = [[0, 50], [30, 40], [30, 60], [0, 50]];
  const input = [[shell, hole]];
  const output = separateTouchingRings(input);
  assert.ok(Math.abs(areaOf(output) - areaOf(input)) < 0.01);
  const key = p => p[0].toFixed(6) + "," + p[1].toFixed(6);
  const shellPoints = new Set(output[0][0].map(key));
  for (const ring of output[0].slice(1)) for (const p of ring) assert.ok(!shellPoints.has(key(p)), "hole still touches the shell");
});

test("findHotspots: groups of at least 5 pixels, ranked, point inside the group", () => {
  const width = 20, structure = new Uint8Array(400);
  const big = [], small = [];
  for (let r = 2; r < 4; r++) for (let c = 2; c < 5; c++) big.push(r * width + c);    // 6 pixels
  for (let r = 10; r < 12; r++) for (let c = 10; c < 12; c++) small.push(r * width + c); // 4 pixels
  for (const p of [...big, ...small]) structure[p] = 1;
  const cells = Int32Array.from([...big, ...small, 300, 301]);
  const spots = findHotspots(cells, width, structure, null, null, null, (c, r) => [c * 10, -r * 10], p => p);
  assert.equal(spots.length, 1);
  assert.equal(spots[0].areaM2, 600);
  const [x, y] = spots[0].projected, column = Math.floor(x / 10), row = Math.floor(-y / 10);
  assert.ok(big.includes(row * width + column), "hotspot point must be a member pixel");
});

test("field results: visits parsed and checked against the site, unvisited and unknown points counted", () => {
  const ring = [[530000, 4570000], [530100, 4570000], [530100, 4570100], [530000, 4570100], [530000, 4570000]];
  const run = { sites: [{ id: "CHG-001", polygons: [[ring]] }] };
  const point = (x, y, props) => ({ type: "Feature", geometry: { type: "Point", coordinates: lonLat([x, y]) },
    properties: { point_id: "CHG-001", site_id: "CHG-001", ...props } });
  const input = { type: "FeatureCollection", features: [
    point(530050, 4570050, { visited_utc: "2026-11-18T08:00:00Z", observed: "construction_visible", gnss_service: "Galileo HAS",
      osnma_authenticated: "yes", horizontal_accuracy_m: "0.12", data_label: "DEMO", owner_name: "ignored" }),
    point(530300, 4570050, { point_id: "CHG-001-H1", visited_utc: "2026-11-18T09:00:00Z", observed: "No access" }),
    point(530050, 4570050, { point_id: "CHG-001-H2", visited_utc: null, observed: null }),
    point(530050, 4570050, { site_id: "CHG-999", visited_utc: "2026-11-18T09:00:00Z", observed: "other" }),
    point(530050, 4570050, { point_id: "X", visited_utc: "2026-11-18T09:00:00Z", observed: "approved" }),
  ] };
  const { results, notVisited, invalid, unknownSites } = parseFieldResults(input, run);
  assert.equal(results.length, 2); assert.equal(notVisited, 1); assert.equal(invalid, 1); assert.deepEqual(unknownSites, ["CHG-999"]);
  assert.equal(results[0].distanceM, 0); assert.equal(results[0].osnmaAuthenticated, "yes"); assert.equal(results[0].accuracyM, 0.12);
  assert.equal(results[0].demo, true); assert.ok(!("owner_name" in results[0]));
  assert.equal(results[1].observed, "no_access"); assert.equal(results[1].distanceM, 200);
  const merged = mergeFieldResults(results, [{ ...results[0], visitedUtc: "2026-11-19T08:00:00.000Z", observed: "earthworks_only" }]);
  assert.equal(merged.length, 2);
  assert.equal(latestVisits(merged).get("CHG-001").observed, "earthworks_only");
  assert.throws(() => parseFieldResults({ type: "Feature" }, run));
});
