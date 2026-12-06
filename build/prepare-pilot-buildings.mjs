import { readFile, rename, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { gunzipSync } from "node:zlib";
import proj4 from "proj4";
import clipping from "polygon-clipping";
import { inspectDataset, sources } from "../dist/server/dataset.js";
import { areaOf, boundsOf, contains, lonLat } from "../dist/server/geometry.js";
import { decodeGeometry, encodePolygons, openReadOnly } from "../dist/server/geopackage.js";

const indexUrl = "https://bfppub.blob.core.windows.net/%24web/2026-11-12/dataset-links.csv";
const dataset = await inspectDataset("data/new-tashkent");
const output = join(dataset.path, "03_context", "landwatch");
await mkdir(output, { recursive: true });
const bounds = boundsOf(dataset.boundary);
const midX = (bounds[0] + bounds[2]) / 2;
const corners = [[bounds[0], bounds[1]], [bounds[0], bounds[3]], [bounds[2], bounds[1]], [bounds[2], bounds[3]]].map(lonLat);
const longitudes = corners.map(point => point[0]), latitudes = corners.map(point => point[1]);
const west = Math.min(...longitudes) - 0.01, east = Math.max(...longitudes) + 0.01;
const south = Math.min(...latitudes) - 0.01, north = Math.max(...latitudes) + 0.01;
const count = 2 ** 9;
function tileXY([lon, lat]) {
  return [Math.floor((lon + 180) / 360 * count),
    Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * count)];
}
const tiles = corners.map(tileXY);
const keys = new Set();
for (let x = Math.min(...tiles.map(point => point[0])); x <= Math.max(...tiles.map(point => point[0])); x++) {
  for (let y = Math.min(...tiles.map(point => point[1])); y <= Math.max(...tiles.map(point => point[1])); y++) {
    let key = "";
    for (let bit = 8; bit >= 0; bit--) key += ((x >> bit) & 1) + 2 * ((y >> bit) & 1);
    keys.add(key);
  }
}
async function download(url) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
      if (!response.ok) throw new Error("HTTP " + response.status);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      if (attempt === 3) throw new Error("Could not read " + url, { cause: error });
      console.error("Retrying", url);
    }
  }
}
const localIndex = process.argv[2];
const localTiles = process.argv[3];
const index = localIndex ? await readFile(localIndex, "utf8") : (await download(indexUrl)).toString("utf8");
const selected = index.split(/\r?\n/).map(line => line.split(","))
  .filter(([country, key]) => country === "Uzbekistan" && keys.has(key));
if (selected.length !== keys.size) throw new Error("Missing Microsoft tiles for " + [...keys].join(", "));
console.log("Microsoft source tiles", selected.map(([, key, , size]) => ({ key, size })));
const downloads = await Promise.all(selected.map(async ([, key, url]) => {
  const packed = localTiles ? await readFile(join(localTiles, "microsoft-" + key + ".gz")) : await download(url);
  const records = gunzipSync(packed).toString("utf8");
  console.log("Loaded", key);
  return records;
}));

const fromWgs84 = proj4("EPSG:4326", "+proj=utm +zone=42 +datum=WGS84 +units=m +no_defs");
const input = openReadOnly(join(dataset.path, sources.buildings));
const known = new Map();
const counts = { osmWest: 0, osmEast: 0, addedWest: 0, addedEast: 0, overlap: 0 };
const centre = box => [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
function* bucketKeys(box) {
  const cell = 100;
  for (let x = Math.floor(box[0] / cell); x <= Math.floor(box[2] / cell); x++) {
    for (let y = Math.floor(box[1] / cell); y <= Math.floor(box[3] / cell); y++) yield x + "/" + y;
  }
}
try {
  for (const { geom } of input.prepare("SELECT geom FROM osm_buildings").iterate()) {
    const shape = decodeGeometry(geom);
    if (shape.type !== "polygons") continue;
    for (const polygon of shape.polygons) {
      const box = boundsOf([polygon]);
      const shape = { polygon, box, area: areaOf([polygon]) };
      for (const key of bucketKeys(box)) {
        const entries = known.get(key);
        if (entries) entries.push(shape);
        else known.set(key, [shape]);
      }
      counts[centre(box)[0] < midX ? "osmWest" : "osmEast"]++;
    }
  }
} finally {
  input.close();
}

const outPath = join(output, "buildings-extra.sqlite");
const staging = outPath + "." + process.pid + ".tmp";
const db = new DatabaseSync(staging);
try {
  db.exec(`
    CREATE TABLE building_footprints(fid INTEGER PRIMARY KEY, geom BLOB NOT NULL);
    CREATE VIRTUAL TABLE rtree_building_footprints_geom USING rtree(id, minx, maxx, miny, maxy);
    BEGIN;
  `);
  const insert = db.prepare("INSERT INTO building_footprints(geom) VALUES (?)");
  const indexShape = db.prepare("INSERT INTO rtree_building_footprints_geom VALUES (?,?,?,?,?)");
  for (const records of downloads) for (const line of records.split("\n")) {
    if (!line.trim()) continue;
    const { geometry, properties } = JSON.parse(line);
    const confidence = properties?.confidence;
    if (!geometry || typeof confidence === "number" && confidence >= 0 && confidence < 0.60) continue;
    const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.type === "MultiPolygon" ? geometry.coordinates : [];
    for (const lonLatPolygon of polygons) {
      const [lon, lat] = lonLatPolygon[0][0];
      if (!Number.isFinite(lon) || !Number.isFinite(lat) || lon < west || lon > east || lat < south || lat > north) continue;
      const polygon = lonLatPolygon.map(ring => ring.map(point => fromWgs84.forward(point).map(n => Math.round(n * 100) / 100)));
      const box = boundsOf([polygon]);
      const middle = centre(box);
      if (!contains(middle, dataset.boundary)) continue;
      const area = areaOf([polygon]);
      if (area < 12) continue;
      const possible = new Set([...bucketKeys(box)].flatMap(key => known.get(key) ?? []));
      const overlaps = [...possible].some(other => {
        const [left, bottom, right, top] = other.box;
        if (box[2] <= left || box[0] >= right || box[3] <= bottom || box[1] >= top) return false;
        return areaOf(clipping.intersection([polygon], [other.polygon])) >= 0.35 * Math.min(area, other.area);
      });
      if (overlaps) { counts.overlap++; continue; }
      const { lastInsertRowid } = insert.run(encodePolygons([polygon]));
      indexShape.run(lastInsertRowid, box[0], box[2], box[1], box[3]);
      counts[middle[0] < midX ? "addedWest" : "addedEast"]++;
    }
  }
  if (counts.addedEast < 1_000) throw new Error("Insufficient additional footprints in the eastern pilot.");
  db.exec("COMMIT");
} finally {
  db.close();
}
await rename(staging, outPath);
await writeFile(join(output, "building-sources.json"), JSON.stringify({
  source: "Microsoft Global ML Building Footprints", license: "CDLA-Permissive-2.0",
  tiles: selected.map(([, key, url, , date]) => ({ key, url, date })), ...counts,
}, null, 2) + "\n");
console.log(counts);
