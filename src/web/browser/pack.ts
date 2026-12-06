import { fromBlob, type GeoTIFFImage } from "geotiff";
import { unzipSync } from "fflate";
import initSqlJs, { type Database, type SqlValue } from "sql.js";
import sqliteWasm from "sql.js/dist/sql-wasm.wasm?url";
import { decodeGeometry } from "../../shared/geopackage.js";
import { areaOf } from "../../server/geometry.js";
import type { DatasetInfo, Grid, MultiPolygon, Reference } from "../../shared/model.js";

const megabyte = 1024 * 1024;
const maxArchive = 320 * megabyte;
const sceneFile = /^s2_(\d{8})_(10m_6band|scl)\.tiff?$/i;
const contextFiles = new Set([
  "pilot_boundary.gpkg", "osm_roads.gpkg", "osm_buildings.gpkg", "validation_points.gpkg",
  "landcover.bin.gz", "vegetation-september-2025.bin.gz", "context-before.png", "context-after.png", "coverage.json",
]);
const basename = (path: string) => path.split(/[\\/]/).at(-1)!.toLowerCase();
const permitted = (name: string) => sceneFile.test(name) || contextFiles.has(name);
let sqlite: ReturnType<typeof initSqlJs> | undefined;

export type BrowserPack = {
  dataset: DatasetInfo;
  scenes: [Blob, Blob];
  masks: [Blob, Blob];
  roads?: Blob;
  buildings?: Blob;
  coverage?: Blob;
  exterior?: [Blob, Blob];
  cropCoverage?: [Blob, Blob];
  references: Reference[];
  spatialReferences: SqlValue[][];
};

export const readSqlite = async (blob?: Blob) => {
  sqlite ??= initSqlJs({ locateFile: () => sqliteWasm });
  const { Database } = await sqlite;
  return new Database(blob ? new Uint8Array(await blob.arrayBuffer()) : undefined);
};

function selectBlobs(files: File[]): Promise<Map<string, Blob>> {
  if (!files.length) throw new Error("Choose a dataset.");
  const stored = new Map<string, Blob>();
  function record(original: string, blob: Blob) {
    const name = basename(original);
    if (!permitted(name)) return;
    if (stored.has(name)) throw new Error("More than one file uses the same Sentinel-2 dataset name.");
    stored.set(name, blob);
  }
  if (files.length === 1 && /\.zip$/i.test(files[0].name)) {
    if (files[0].size > maxArchive) throw new Error("The dataset exceeds the 320 MB import limit.");
    return files[0].arrayBuffer().then(bytes => {
      let expandedSize = 0;
      const unpacked = unzipSync(new Uint8Array(bytes), { filter: entry => {
        if (!permitted(basename(entry.name))) return false;
        expandedSize += entry.originalSize;
        if (expandedSize > maxArchive) throw new Error("The dataset exceeds the 320 MB import limit.");
        return true;
      } });
      for (const [name, bytes] of Object.entries(unpacked)) record(name, new Blob([new Uint8Array(bytes)]));
      return stored;
    });
  }
  let size = 0;
  for (const file of files) {
    if (permitted(basename(file.name))) size += file.size;
    if (size > maxArchive) throw new Error("The dataset exceeds the 320 MB import limit.");
    record(file.name, file);
  }
  return Promise.resolve(stored);
}

const readDate = (value: string) => value.slice(0, 4) + "-" + value.slice(4, 6) + "-" + value.slice(6, 8);

export function imageGrid(image: GeoTIFFImage, bands: number): Grid {
  const [west, north] = image.getOrigin();
  const [dx, dy] = image.getResolution();
  const width = image.getWidth(), height = image.getHeight();
  if (image.getGeoKeys().ProjectedCSTypeGeoKey !== 32642 || dx !== 10 || dy !== -10 ||
      !Number.isFinite(west) || !Number.isFinite(north) || width <= 0 || height <= 0 || width * height > 10_000_000 ||
      image.getSamplesPerPixel() !== bands) {
    throw new Error("Use aligned 10 m Sentinel-2 GeoTIFFs in EPSG:32642.");
  }
  return { west, north, width, height, pixel: dx };
}

export async function readImage(blob: Blob, expected: Grid, bands: 6): Promise<Uint16Array>;
export async function readImage(blob: Blob, expected: Grid, bands: 1): Promise<Uint8Array>;
export async function readImage(blob: Blob, expected: Grid, bands: 1 | 6): Promise<Uint16Array | Uint8Array> {
  const tiff = await fromBlob(blob);
  try {
    const image = await tiff.getImage();
    const actual = imageGrid(image, bands);
    if (actual.width !== expected.width || actual.height !== expected.height ||
      actual.west !== expected.west || actual.north !== expected.north) throw new Error("The four rasters must share an aligned grid.");
    const values = await image.readRasters({ interleave: true });
    if (bands === 6 && values instanceof Uint16Array || bands === 1 && values instanceof Uint8Array) return values;
    throw new Error("The images must use UInt16 reflectance and UInt8 quality masks.");
  } finally { await tiff.close(); }
}

function rasterBoundary(grid: Grid): MultiPolygon {
  const right = grid.west + grid.width * grid.pixel;
  const bottom = grid.north - grid.height * grid.pixel;
  return [[[[grid.west, grid.north], [right, grid.north], [right, bottom], [grid.west, bottom], [grid.west, grid.north]]]];
}

function query(db: Database, sql: string) { return db.exec(sql)[0]?.values ?? []; }

async function checkedReferences(file: Blob): Promise<Reference[]> {
  const db = await readSqlite(file);
  try {
    const points = query(db, "SELECT point_id,suggested_label,geom FROM validation_points ORDER BY fid");
    if (points.length !== 26) throw new Error("The challenge validation layer must contain 26 points.");
    return points.map(([id, label, geometry]) => {
      if (!(geometry instanceof Uint8Array) || label !== "construction_change" && label !== "unchanged" && label !== "uncertain") {
        throw new Error("Invalid reference dataset.");
      }
      const shape = decodeGeometry(geometry);
      if (shape.type !== "point") throw new Error("Expected a reference point.");
      return { id: String(id), label, position: shape.point };
    });
  } finally { db.close(); }
}

export async function loadPack(files: File[]): Promise<BrowserPack> {
  const blobs = await selectBlobs(files);
  const candidates = [...blobs].flatMap(([name, blob]) => {
    const match = sceneFile.exec(name);
    return match ? [{ date: readDate(match[1]), type: match[2].toLowerCase(), blob }] : [];
  }).sort((a, b) => a.date.localeCompare(b.date));
  const scenePairs = candidates.filter(item => item.type === "10m_6band");
  const masks = scenePairs.map(({ date }) => candidates.find(item => item.type === "scl" && item.date === date)?.blob);
  if (scenePairs.length !== 2 || !masks[0] || !masks[1]) throw new Error("Choose two GeoTIFF scenes and both matching SCL masks.");
  const [before, after] = scenePairs;
  if (before.date >= after.date || [before.date, after.date].some(date => {
    const stamp = new Date(date + "T00:00:00Z");
    return !Number.isFinite(stamp.getTime()) || stamp.toISOString().slice(0, 10) !== date;
  })) throw new Error("The two scene names must give different valid dates.");
  const tiff = await fromBlob(before.blob);
  let grid: Grid;
  try { grid = imageGrid(await tiff.getImage(), 6); }
  finally { await tiff.close(); }

  const originalBoundary = blobs.get("pilot_boundary.gpkg");
  let boundary = rasterBoundary(grid);
  let region = "";
  let spatialReferences: SqlValue[][] = [];
  let official = false;
  if (originalBoundary) {
    const db = await readSqlite(originalBoundary);
    try {
      const row = query(db, "SELECT geom,region,period_1_date,period_2_date FROM pilot_boundary")[0];
      if (!row || !(row[0] instanceof Uint8Array)) throw new Error("Invalid pilot boundary.");
      const shape = decodeGeometry(row[0]);
      if (shape.type !== "polygons") throw new Error("Invalid pilot boundary.");
      boundary = shape.polygons;
      region = String(row[1]);
      official = before.date === row[2] && after.date === row[3];
      spatialReferences = query(db, "SELECT srs_name,srs_id,organization,organization_coordsys_id,definition,description FROM gpkg_spatial_ref_sys WHERE srs_id IN (-1,0,4326,32642)");
    } finally { db.close(); }
  }
  const name = files[0].webkitRelativePath?.split("/")[0] || (files.length === 1 ? files[0].name : "Sentinel-2");
  const referencesFile = official ? blobs.get("validation_points.gpkg") : undefined;
  const references = referencesFile ? await checkedReferences(referencesFile) : [];
  const result: BrowserPack = {
    dataset: {
      name: originalBoundary ? "New Tashkent" : "Imported scenes", region, path: name,
      beforeDate: before.date, afterDate: after.date, grid, areaKm2: areaOf(boundary) / 1_000_000,
      boundary, key: crypto.randomUUID(), hasReferences: references.length > 0,
    },
    scenes: [before.blob, after.blob], masks: [masks[0], masks[1]], references, spatialReferences,
    roads: blobs.get("osm_roads.gpkg"), buildings: blobs.get("osm_buildings.gpkg"), coverage: blobs.get("coverage.json"),
  };
  const cover = official ? blobs.get("landcover.bin.gz") : undefined;
  const vegetation = blobs.get("vegetation-september-2025.bin.gz");
  if (cover && vegetation) result.cropCoverage = [cover, vegetation];
  const contextBefore = blobs.get("context-before.png"), contextAfter = blobs.get("context-after.png");
  if (official && result.coverage && contextBefore && contextAfter) result.exterior = [contextBefore, contextAfter];
  return result;
}
