import { gunzipSync, strToU8, zipSync } from "fflate";
import type { Database, SqlValue } from "sql.js";
import { completeRun, detect, type LandContext } from "../../shared/detection.js";
import { candidateSchema, decodeGeometry, encodePolygons } from "../../shared/geopackage.js";
import { scanOnline, type RasterImage } from "../../shared/online-detection.js";
import { displayReflectance } from "../../shared/reflectance.js";
import { report } from "../../shared/report.js";
import { boundsOf } from "../../server/geometry.js";
import type { DatasetInfo, Grid, PreviewName, Ring, Run, Step } from "../../shared/model.js";
import type { ScanArea } from "../../shared/online.js";
import { loadPack, readImage, readSqlite, type BrowserPack } from "./pack.js";

type PreviewFiles = Record<PreviewName, Blob>;
export type BrowserTask =
  | { kind: "open"; files: File[] }
  | { kind: "analyze"; pack: BrowserPack }
  | { kind: "export"; pack: BrowserPack; run: Run }
  | { kind: "online"; request: ScanArea };
export type BrowserResult = { pack: BrowserPack; previews: Partial<PreviewFiles> } | Run | Blob | Awaited<ReturnType<typeof scanOnline>>;

const worker = globalThis as unknown as {
  onmessage: ((event: MessageEvent<BrowserTask>) => void) | null;
  postMessage: (data: { result: BrowserResult } | { step: string } | { error: string }) => void;
};
const progress = (step: string) => worker.postMessage({ step });

function canvasFor(width: number, height: number) {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Use a browser with OffscreenCanvas support.");
  return { canvas, context };
}

async function png({ width, height, pixels }: RasterImage) {
  const { canvas, context } = canvasFor(width, height);
  context.putImageData(new ImageData(pixels, width, height), 0, 0);
  return canvas.convertToBlob({ type: "image/png" });
}

const color = Uint8Array.from({ length: 65536 }, (_, value) => displayReflectance(value));

function rgb(data: Uint16Array, grid: Grid) {
  const { width, height } = grid;
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let i = 0, p = 0; i < data.length; i += 6, p += 4) {
    const present = data[i] !== 65535 && data[i + 1] !== 65535 && data[i + 2] !== 65535;
    pixels[p] = present ? color[data[i + 2]] : 238;
    pixels[p + 1] = present ? color[data[i + 1]] : 241;
    pixels[p + 2] = present ? color[data[i]] : 248;
    pixels[p + 3] = 255;
  }
  return png({ width, height, pixels });
}

async function drawContext(file: Blob | undefined, grid: Grid, roads: boolean) {
  const width = Math.min(1500, grid.width);
  const height = Math.max(1, Math.round(grid.height * width / grid.width));
  const { canvas, context } = canvasFor(width, height);
  if (!file) return canvas.convertToBlob();
  const sx = width / (grid.width * grid.pixel);
  const sy = height / (grid.height * grid.pixel);
  const draw = (ring: Ring) => {
    if (!ring.length) return;
    const [first, ...rest] = ring;
    context.moveTo((first[0] - grid.west) * sx, (grid.north - first[1]) * sy);
    for (const [x, y] of rest) context.lineTo((x - grid.west) * sx, (grid.north - y) * sy);
  };
  context.strokeStyle = roads ? "rgba(235,241,249,0.65)" : "rgba(218,202,250,0.7)";
  context.lineWidth = roads ? 1.1 : 0.85;
  context.lineJoin = "round";
  const db = await readSqlite(file);
  const statement = db.prepare(roads ? "SELECT geom FROM osm_roads WHERE is_drivable = 1" : "SELECT geom FROM osm_buildings");
  try {
    let count = 0;
    context.beginPath();
    while (statement.step()) {
      const [item] = statement.get();
      if (!(item instanceof Uint8Array)) continue;
      const shape = decodeGeometry(item);
      if (shape.type === "lines") shape.lines.forEach(draw);
      if (shape.type === "polygons") shape.polygons.forEach(polygon => polygon.forEach(draw));
      if (++count % 1024 === 0) { context.stroke(); context.beginPath(); }
    }
    context.stroke();
  } finally { statement.free(); db.close(); }
  return canvas.convertToBlob();
}

async function open(files: File[]) {
  progress("Reading local dataset");
  const pack = await loadPack(files);
  const { grid } = pack.dataset;
  const previews: Partial<PreviewFiles> = {};
  previews["before.png"] = await rgb(await readImage(pack.scenes[0], grid, 6), grid);
  previews["after.png"] = await rgb(await readImage(pack.scenes[1], grid, 6), grid);
  await Promise.all(pack.masks.map(blob => readImage(blob, grid, 1)));
  previews["roads.png"] = await drawContext(pack.roads, grid, true);
  previews["buildings.png"] = await drawContext(pack.buildings, grid, false);
  if (pack.exterior && pack.coverage) {
    const metadata = JSON.parse(await pack.coverage.text()) as { view: Grid };
    const view = metadata.view;
    if (view && [view.west, view.north, view.width, view.height, view.pixel].every(Number.isFinite) &&
        view.width > 0 && view.height > 0 && view.pixel > 0) {
      pack.dataset.context = { path: "", view, buildings: false };
      [previews["context-before.png"], previews["context-after.png"]] = pack.exterior;
    }
  }
  return { pack, previews };
}

async function landCover(pack: BrowserPack): Promise<LandContext | null> {
  if (!pack.cropCoverage) return null;
  const size = pack.dataset.grid.width * pack.dataset.grid.height;
  const [cover, septemberNdvi] = await Promise.all(pack.cropCoverage.map(async blob => {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (bytes.length < 18 || new DataView(bytes.buffer).getUint32(bytes.length - 4, true) !== size) {
      throw new Error("The land cover context does not match the analysis grid.");
    }
    return gunzipSync(bytes, { out: new Uint8Array(size) });
  }));
  return { cover, septemberNdvi };
}

async function analyze(pack: BrowserPack) {
  const { dataset, scenes, masks } = pack;
  const { grid } = dataset;
  progress("Reading local dataset");
  const [first, last, firstMask, lastMask, context] = await Promise.all([
    readImage(scenes[0], grid, 6), readImage(scenes[1], grid, 6),
    readImage(masks[0], grid, 1), readImage(masks[1], grid, 1), landCover(pack),
  ]);
  progress("Comparing images");
  const patches = detect(first, last, firstMask, lastMask, dataset, context, (step: Step) => progress(step));
  progress("Checking reference points");
  return completeRun(dataset, patches, pack.references, crypto.randomUUID());
}

const wgs84 = 'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]]';
const defaultReferences: SqlValue[][] = [
  ["Undefined Cartesian", -1, "NONE", -1, "undefined", "Undefined Cartesian coordinate reference system"],
  ["Undefined geographic", 0, "NONE", 0, "undefined", "Undefined geographic coordinate reference system"],
  ["WGS 84", 4326, "EPSG", 4326, wgs84, null],
  ["WGS 84 / UTM zone 42N", 32642, "EPSG", 32642,
    'PROJCS["WGS 84 / UTM zone 42N",' + wgs84 + ',PROJECTION["Transverse_Mercator"],PARAMETER["latitude_of_origin",0],PARAMETER["central_meridian",69],PARAMETER["scale_factor",0.9996],PARAMETER["false_easting",500000],PARAMETER["false_northing",0],UNIT["metre",1]]', null],
];

function writePolygons(db: Database, pack: BrowserPack, run: Run) {
  db.run(candidateSchema);
  const references = pack.spatialReferences.length ? pack.spatialReferences : defaultReferences;
  const crs = db.prepare("INSERT INTO gpkg_spatial_ref_sys VALUES (?, ?, ?, ?, ?, ?)");
  try { for (const row of references) crs.run(row); }
  finally { crs.free(); }
  const bounds = run.sites.length ? boundsOf(run.sites.flatMap(site => site.polygons)) : [null, null, null, null];
  db.run("INSERT INTO gpkg_contents(table_name,data_type,identifier,min_x,min_y,max_x,max_y,srs_id) VALUES ('candidate_sites','features','candidate_sites',?,?,?,?,32642)", bounds);
  db.run("INSERT INTO gpkg_geometry_columns VALUES ('candidate_sites','geom','MULTIPOLYGON',32642,0,0)");
  const insert = db.prepare("INSERT INTO candidate_sites(geom,site_id,area_m2,priority_rank,status,priority_reason,evidence_note,field_like) VALUES (?,?,?,?,?,?,?,?)");
  try {
    for (const site of run.sites) {
      insert.run([encodePolygons(site.polygons), site.id, site.areaM2, site.rank, site.status, site.priorityReason, site.evidence, Number(Boolean(site.fieldLike))]);
    }
  } finally { insert.free(); }
  db.run("COMMIT");
}

async function makeExport(pack: BrowserPack, run: Run) {
  const { summary, validation, queue } = report(pack.dataset, run);
  const db = await readSqlite();
  try {
    writePolygons(db, pack, run);
    const zipped = zipSync({
      "summary_metrics.csv": strToU8(summary),
      "validation_results.csv": strToU8(validation),
      "review_queue.geojson": strToU8(JSON.stringify(queue) + "\n"),
      "candidate_sites.gpkg": db.export(),
    }, { level: 3 });
    return new Blob([new Uint8Array(zipped)], { type: "application/zip" });
  } finally { db.close(); }
}

async function forOnline(image: RasterImage) {
  const blob = await png(image);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 8192) binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  return "data:image/png;base64," + btoa(binary);
}

worker.onmessage = async ({ data }) => {
  try {
    let result: BrowserResult;
    switch (data.kind) {
      case "open": result = await open(data.files); break;
      case "analyze": result = await analyze(data.pack); break;
      case "export": result = await makeExport(data.pack, data.run); break;
      case "online": result = await scanOnline(data.request, progress, forOnline); break;
    }
    worker.postMessage({ result });
  } catch (error) {
    worker.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
