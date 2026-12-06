import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { fromFile, fromUrl } from "geotiff";
import { PNG } from "pngjs";
import { inspectDataset } from "../dist/server/dataset.js";
import { lonLat } from "../dist/server/geometry.js";
import { displayReflectance } from "../dist/server/preview.js";

const dataset = await inspectDataset("data/new-tashkent");
const { grid } = dataset;
const output = join(dataset.path, "03_context", "landwatch");
await mkdir(output, { recursive: true });
const east = grid.west + grid.width * grid.pixel;
const south = grid.north - grid.height * grid.pixel;
const view = {
  west: Math.floor((grid.west - 13_000) / 20) * 20,
  north: Math.ceil((grid.north + 7_000) / 20) * 20,
  width: 0,
  height: 0,
  pixel: 20,
};
view.width = Math.ceil((east + 13_000 - view.west) / view.pixel);
view.height = Math.ceil((view.north - south + 7_000) / view.pixel);

const worldCover = "https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N39E069_Map.tif";
const stac = "https://earth-search.aws.element84.com/v1/collections/sentinel-2-l2a/items";
const args = process.argv.slice(2);
const localLandCover = args.find(arg => !arg.startsWith("--"));
const refreshSentinel = args.includes("--refresh-sentinel");
const scenes = {
  before: "S2B_42TWL_20230817_0_L2A",
  after: "S2B_42TWL_20250816_0_L2A",
};

async function readWindow(source, box, overview = false) {
  for (let attempt = 1; ; attempt++) {
    try { return await readCrop(source, box, overview); }
    catch (error) {
      if (!source.startsWith("https:") || attempt === 3) throw error;
      console.error("Retrying", source);
    }
  }
}

async function readCrop(source, box, overview) {
  const tiff = source.startsWith("https:") ? await fromUrl(source, { blockSize: 65536, cacheSize: 160 }) : await fromFile(source);
  try {
    const base = await tiff.getImage();
    const image = overview && await tiff.getImageCount() > 1 ? await tiff.getImage(1) : base;
    const [west, north] = base.getOrigin();
    const [dx, dy] = image.getResolution(base);
    const [left, bottom, right, top] = box;
    const x = Math.floor((left - west) / dx), y = Math.floor((top - north) / dy);
    const width = Math.ceil((right - west) / dx) - x;
    const height = Math.ceil((bottom - north) / dy) - y;
    if (x < 0 || y < 0 || x + width > image.getWidth() || y + height > image.getHeight()) {
      throw new Error("Requested area extends beyond " + source);
    }
    const values = await image.readRasters({ window: [x, y, x + width, y + height], interleave: true });
    console.log("Read", source.split("/").at(-1), width, height);
    return { values, width, dx, dy, west: west + x * dx, north: north + y * dy };
  } finally {
    await tiff.close();
  }
}

function valueAt(tile, x, y) {
  const col = Math.floor((x - tile.west) / tile.dx), row = Math.floor((y - tile.north) / tile.dy);
  return tile.values[row * tile.width + col];
}

async function prepareColour(name, id) {
  const snapshot = await readFile(".tmp/pilot-stac-" + name + ".json", "utf8").catch(() => null);
  const cachedItem = snapshot && JSON.parse(snapshot).features.find(feature => feature.id === id);
  const scene = cachedItem || await item(id);
  const box = [view.west, view.north - view.height * view.pixel, view.west + view.width * view.pixel, view.north];
  const bands = await Promise.all(["red", "green", "blue"].map(name => readBand(scene, name, box)));
  const png = new PNG({ width: view.width, height: view.height });
  let missing = 0;
  for (let row = 0; row < view.height; row++) for (let col = 0; col < view.width; col++) {
    const x = view.west + (col + 0.5) * view.pixel;
    const y = view.north - (row + 0.5) * view.pixel;
    const index = (row * view.width + col) * 4;
    // The native 10 m image fully covers this part of the composite. Keep it transparent here.
    if (x - 10 >= grid.west && x + 10 <= east && y - 10 >= south && y + 10 <= grid.north) continue;
    let present = true;
    for (const [channel, { tile, scale, offset }] of bands.entries()) {
      const dn = valueAt(tile, x, y);
      if (!dn) present = false;
      png.data[index + channel] = displayReflectance((dn * scale + offset) * 10_000);
    }
    if (present) png.data[index + 3] = 255;
    else missing++;
  }
  if (missing) throw new Error("Incomplete Sentinel-2 coverage around the pilot: " + missing + " pixels.");
  await writeFile(join(output, "context-" + name + ".png"), PNG.sync.write(png));
}

async function item(id) {
  const response = await fetch(stac + "/" + id, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error("Sentinel-2 item " + id + " returned HTTP " + response.status);
  return response.json();
}

async function readBand(scene, name, box) {
  const asset = scene.assets[name];
  const tile = await readWindow(asset.href, box, name !== "scl");
  const { scale = 1, offset = 0 } = asset["raster:bands"]?.[0] ?? {};
  // The legacy catalog can retain the original offset in the band metadata of a harmonized COG.
  return { tile, scale, offset: scene.properties["earthsearch:boa_offset_applied"] ? 0 : offset };
}

async function prepareLandCover() {
  const corners = [[grid.west, south], [east, south], [grid.west, grid.north], [east, grid.north]].map(lonLat);
  const longs = corners.map(point => point[0]), lats = corners.map(point => point[1]);
  const tile = await readWindow(localLandCover || worldCover, [
    Math.min(...longs) - 0.0003, Math.min(...lats) - 0.0003,
    Math.max(...longs) + 0.0003, Math.max(...lats) + 0.0003,
  ]);
  const classes = new Uint8Array(grid.width * grid.height);
  const counts = {};
  for (let row = 0; row < grid.height; row++) for (let col = 0; col < grid.width; col++) {
    const [lon, lat] = lonLat([grid.west + (col + 0.5) * grid.pixel, grid.north - (row + 0.5) * grid.pixel]);
    const value = valueAt(tile, lon, lat);
    if (!value) throw new Error("Incomplete WorldCover classification in the pilot.");
    classes[row * grid.width + col] = value;
    counts[value] = (counts[value] ?? 0) + 1;
  }
  await writeFile(join(output, "landcover.bin.gz"), gzipSync(classes));
  console.log("WorldCover classes", counts);
}

async function prepareFollowUp() {
  const id = "S2B_42TWL_20250925_0_L2A";
  const snapshot = await readFile(".tmp/pilot-stac-autumn.json", "utf8").catch(() => null);
  const cachedItem = snapshot && JSON.parse(snapshot).features.find(feature => feature.id === id);
  const scene = cachedItem || await item(id);
  const box = [grid.west, south, east, grid.north];
  const [red, nir, scl] = await Promise.all(["red", "nir", "scl"].map(name => readBand(scene, name, box)));
  const values = new Uint8Array(grid.width * grid.height);
  let clear = 0;
  for (let row = 0; row < grid.height; row++) for (let col = 0; col < grid.width; col++) {
    const x = grid.west + (col + 0.5) * grid.pixel, y = grid.north - (row + 0.5) * grid.pixel;
    const quality = valueAt(scl.tile, x, y);
    if (quality !== 4 && quality !== 5 && quality !== 7) continue;
    const r = valueAt(red.tile, x, y), n = valueAt(nir.tile, x, y);
    if (!r || !n) continue;
    const visible = Math.max(0, r * red.scale + red.offset), infrared = Math.max(0, n * nir.scale + nir.offset);
    const ndvi = (infrared - visible) / (infrared + visible || 1);
    values[row * grid.width + col] = 1 + Math.round((1 + ndvi) * 100);
    clear++;
  }
  if (clear < values.length * 0.90) throw new Error("Too little valid follow-up imagery.");
  await writeFile(join(output, "vegetation-september-2025.bin.gz"), gzipSync(values));
  console.log("Valid follow-up pixels", clear);
}

async function ifMissing(name, prepare, refresh = false) {
  const exists = await access(join(output, name)).then(() => true, () => false);
  if (refresh || !exists) await prepare();
}

const results = await Promise.allSettled([
  ifMissing("landcover.bin.gz", prepareLandCover),
  ifMissing("vegetation-september-2025.bin.gz", prepareFollowUp, refreshSentinel),
  ...Object.entries(scenes).map(([name, id]) => ifMissing("context-" + name + ".png", () => prepareColour(name, id), refreshSentinel)),
]);
for (const result of results) if (result.status === "rejected") console.error(result.reason);
if (results.some(result => result.status === "rejected")) process.exitCode = 1;
else await writeFile(join(output, "coverage.json"), JSON.stringify({ datasetKey: dataset.key, view }, null, 2) + "\n");
