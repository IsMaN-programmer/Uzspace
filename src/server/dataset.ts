import { createHash } from "node:crypto";
import { open, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fromFile } from "geotiff";
import type { DatasetInfo, Grid, Reference } from "../shared/model.js";
import { decodeGeometry, openReadOnly } from "./geopackage.js";
import { areaOf } from "./geometry.js";

export const sources = {
  boundary: "01_aoi/pilot_boundary.gpkg",
  before: "02_sentinel2/s2_20230817_10m_6band.tif",
  beforeScl: "02_sentinel2/s2_20230817_scl.tif",
  after: "02_sentinel2/s2_20250816_10m_6band.tif",
  afterScl: "02_sentinel2/s2_20250816_scl.tif",
  roads: "03_context/osm_roads.gpkg",
  buildings: "03_context/osm_buildings.gpkg",
  development: "04_validation/dev_examples.gpkg",
  validation: "04_validation/validation_points.gpkg",
} as const;

export function readRaster(file: string, bands: 6, grid: Grid): Promise<Uint16Array>;
export function readRaster(file: string, bands: 1, grid: Grid): Promise<Uint8Array>;
export async function readRaster(file: string, bands: 1 | 6, grid: Grid): Promise<Uint16Array | Uint8Array> {
  const tiff = await fromFile(file);
  try {
    const image = await tiff.getImage();
    const [west, north] = image.getOrigin();
    const [dx, dy] = image.getResolution();
    if (image.getWidth() !== grid.width || image.getHeight() !== grid.height ||
        dx !== grid.pixel || dy !== -grid.pixel || west !== grid.west || north !== grid.north ||
        image.getSamplesPerPixel() !== bands || image.getGeoKeys().ProjectedCSTypeGeoKey !== 32642) {
      throw new Error("The two Sentinel-2 periods and their quality masks must use the same 10 m UTM grid.");
    }
    const values = await image.readRasters({ interleave: true });
    if (bands === 6 && values instanceof Uint16Array || bands === 1 && values instanceof Uint8Array) return values;
    throw new Error("Unexpected Sentinel-2 raster encoding.");
  } finally {
    await tiff.close();
  }
}

async function packDirectory(path: string) {
  for (const candidate of [resolve(path), resolve(path, "uzspace_ch2_new_tashkent_pack")]) {
    try {
      if ((await stat(join(candidate, sources.boundary))).isFile()) return candidate;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
  }
  throw new Error("Select the unpacked New Tashkent data pack containing 01_aoi and 02_sentinel2.");
}

export async function inspectDataset(folder: string): Promise<DatasetInfo> {
  const path = await packDirectory(folder);
  const hash = createHash("sha256");
  for (const relative of Object.values(sources)) {
    const file = await open(join(path, relative), "r").catch(() => {
      throw new Error("Required file missing or unreadable: " + relative);
    });
    try {
      const { size } = await file.stat();
      const sampleSize = Math.min(size, 65536);
      const sample = Buffer.alloc(sampleSize * 2);
      await file.read(sample, 0, sampleSize, 0);
      await file.read(sample, sampleSize, sampleSize, size - sampleSize);
      hash.update(relative + ":" + size).update(sample);
    } finally {
      await file.close();
    }
  }
  const db = openReadOnly(join(path, sources.boundary));
  const tiff = await fromFile(join(path, sources.before));
  try {
    const row = db.prepare("SELECT geom, region, period_1_date, period_2_date FROM pilot_boundary").get();
    if (!row || !(row.geom instanceof Uint8Array)) throw new Error("Missing pilot boundary polygon.");
    const shape = decodeGeometry(row.geom);
    if (shape.type !== "polygons") throw new Error("The pilot boundary must be a polygon.");
    const image = await tiff.getImage();
    const [west, north] = image.getOrigin();
    const [dx, dy] = image.getResolution();
    if (dx !== 10 || dy !== -10 || image.getGeoKeys().ProjectedCSTypeGeoKey !== 32642 ||
        image.getWidth() * image.getHeight() > 10_000_000) {
      throw new Error("Expected the official 10 m New Tashkent grid in EPSG:32642.");
    }
    return {
      key: hash.digest("hex").slice(0, 24),
      name: "New Tashkent",
      region: String(row.region),
      beforeDate: String(row.period_1_date),
      afterDate: String(row.period_2_date),
      areaKm2: areaOf(shape.polygons) / 1_000_000,
      boundary: shape.polygons,
      grid: { width: image.getWidth(), height: image.getHeight(), west, north, pixel: dx },
      path,
    };
  } finally {
    db.close();
    await tiff.close();
  }
}

export function readReferences(path: string, split: "development" | "validation"): Reference[] {
  const db = openReadOnly(join(path, sources[split]));
  try {
    const rows = db.prepare(split === "development"
      ? "SELECT point_id, label, stratum, geom FROM dev_examples ORDER BY fid"
      : "SELECT point_id, suggested_label AS label, stratum, geom FROM validation_points ORDER BY fid").all();
    if (rows.length !== (split === "development" ? 8 : 26)) throw new Error("Unexpected number of " + split + " points.");
    return rows.map(row => {
      const label = row.label;
      if ((label !== "construction_change" && label !== "unchanged" && label !== "uncertain") || !(row.geom instanceof Uint8Array)) {
        throw new Error("Invalid " + split + " point.");
      }
      const shape = decodeGeometry(row.geom);
      if (shape.type !== "point") throw new Error("The reference geometry must be a point.");
      return { id: String(row.point_id), label, position: shape.point, stratum: String(row.stratum ?? "") };
    });
  } finally {
    db.close();
  }
}
