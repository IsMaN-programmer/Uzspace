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

export async function readSeasonal(grid: Grid, file = seasonalFile): Promise<Seasonal | null> {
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
        dy !== -grid.pixel || west !== grid.west || north !== grid.north || image.getSamplesPerPixel() !== 2) {
      throw new Error("The seasonal layer " + path + " does not match the 10 m pilot grid. Regenerate it with scripts/fetch_seasonal_ndvi.py.");
    }
    const [maxNdvi, observations] = await image.readRasters({ interleave: false }) as unknown as [Int16Array, Int16Array];
    if (!(maxNdvi instanceof Int16Array) || !(observations instanceof Int16Array)) throw new Error("Unexpected seasonal layer encoding.");
    return { maxNdvi, observations, path };
  } finally {
    await tiff.close();
  }
}
