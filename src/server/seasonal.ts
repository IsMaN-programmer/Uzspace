import { stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fromFile } from "geotiff";
import type { Grid } from "../shared/model.js";

// Optional 2025 re-greening layer produced by scripts/fetch_seasonal_ndvi.py:
// band 1 = max NDVI x 10000 over clear Sentinel-2 L2A scenes 2025-04-01..2025-07-31, band 2 = clear observations.
export const seasonalFile = "s2_maxndvi_2025_aprjul.tif";
// Optional follow-up layer, same format, clear scenes 2026-04-01..2026-07-31 (the next growing season).
export const followupFile = "s2_maxndvi_2026_aprjul.tif";
export const seasonalNoData = -32768;

export type Seasonal = { maxNdvi: Int16Array; observations: Int16Array; path: string };

export function layersDirectory() {
  return process.env.LANDWATCH_LAYERS_DIR ? resolve(process.env.LANDWATCH_LAYERS_DIR) : resolve("layers");
}

// Optional Sentinel-1 change layer produced by scripts/fetch_s1_backscatter.py:
// band 1 = VV change 2025-2023 (dB x 100, mean over same-geometry tracks), band 2 = VH change, band 3 = tracks.
export const radarFile = "s1_change_2023_2025.tif";
export type Radar = { vv: Int16Array; vh: Int16Array; tracks: Int16Array; path: string };

// Optional "already built before period 1" context produced by scripts/fetch_ghsl_built.py: Copernicus GHSL
// GHS-BUILT-S R2023A, epoch 2018, built-up m2 per 10 m cell (0-100), 255 = no data. Context only, never change evidence.
export const builtFile = "ghsl_built_s_2018.tif";
export type Built = { surface: Uint8Array; path: string };

export async function readBuilt(grid: Grid): Promise<Built | null> {
  const bands = await readGridLayer(grid, builtFile, 1, "scripts/fetch_ghsl_built.py", Uint8Array);
  return bands && { surface: bands.data[0] as Uint8Array, path: bands.path };
}

export async function readRadar(grid: Grid): Promise<Radar | null> {
  const bands = await readGridLayer(grid, radarFile, 3, "scripts/fetch_s1_backscatter.py");
  return bands && { vv: bands.data[0] as Int16Array, vh: bands.data[1] as Int16Array, tracks: bands.data[2] as Int16Array, path: bands.path };
}

export async function readSeasonal(grid: Grid, file = seasonalFile): Promise<Seasonal | null> {
  const bands = await readGridLayer(grid, file, 2, "scripts/fetch_seasonal_ndvi.py");
  return bands && { maxNdvi: bands.data[0] as Int16Array, observations: bands.data[1] as Int16Array, path: bands.path };
}

async function readGridLayer(grid: Grid, file: string, count: number, script: string,
    kind: typeof Int16Array | typeof Uint8Array = Int16Array): Promise<{ data: (Int16Array | Uint8Array)[]; path: string } | null> {
  const path = join(layersDirectory(), file);
  try {
    if (!(await stat(path)).isFile()) return null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  const tiff = await fromFile(path);
  try {
    const image = await tiff.getImage();
    const [west, north] = image.getOrigin();
    const [dx, dy] = image.getResolution();
    if (image.getWidth() !== grid.width || image.getHeight() !== grid.height || dx !== grid.pixel ||
        dy !== -grid.pixel || west !== grid.west || north !== grid.north || image.getSamplesPerPixel() !== count) {
      throw new Error("The layer " + path + " does not match the 10 m pilot grid. Regenerate it with " + script + ".");
    }
    const data = await image.readRasters({ interleave: false }) as unknown as (Int16Array | Uint8Array)[];
    if (!data.every(band => band instanceof kind)) throw new Error("Unexpected encoding in " + path + ".");
    return { data, path };
  } finally {
    await tiff.close();
  }
}
