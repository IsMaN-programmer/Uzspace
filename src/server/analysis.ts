import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import type { DatasetInfo, Run, Step } from "../shared/model.js";
import { completeRun, detect, type LandContext } from "../shared/detection.js";
import { readRaster, readReferences, sources } from "./dataset.js";
export { detect } from "../shared/detection.js";

export async function readLandContext(dataset: Pick<DatasetInfo,"context"|"grid">): Promise<LandContext | null> {
  if (!dataset.context) return null;
  const size = dataset.grid.width * dataset.grid.height;
  const bands = ["landcover.bin.gz", "vegetation-september-2025.bin.gz"].map(async file => {
    const bytes = gunzipSync(await readFile(join(dataset.context!.path, file)), { maxOutputLength: size });
    if (bytes.length !== size) throw new Error("The land cover context does not match the analysis grid.");
    return bytes;
  });
  const [cover, septemberNdvi] = await Promise.all(bands);
  return { cover, septemberNdvi };
}

export async function analyze(dataset: DatasetInfo, progress: (step: Step) => void, split: "validation" | "development" = "validation"): Promise<Run> {
  progress("Reading local dataset");
  const grid = dataset.grid;
  const [a, b, qa, qb, land] = await Promise.all([
    readRaster(join(dataset.path, sources.before), 6, grid),
    readRaster(join(dataset.path, sources.after), 6, grid),
    readRaster(join(dataset.path, sources.beforeScl), 1, grid),
    readRaster(join(dataset.path, sources.afterScl), 1, grid),
    readLandContext(dataset),
  ]);
  progress("Comparing images");
  const patches = detect(a, b, qa, qb, dataset, land, progress);
  progress("Checking reference points");
  const references = readReferences(dataset.path, split);
  progress("Saving results");
  return completeRun(dataset, patches, references, randomUUID());
}
