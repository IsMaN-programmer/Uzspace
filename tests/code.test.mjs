// Unit checks on the built code (run npm run build first). Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { areaOf, separateTouchingRings } from "../dist/server/geometry.js";
import { findHotspots } from "../dist/server/hotspots.js";
import { approvalLabels, approvalText } from "../dist/shared/model.js";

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
