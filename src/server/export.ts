import { mkdir, mkdtemp, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import type { DatasetInfo, Run } from "../shared/model.js";
import { sources } from "./dataset.js";
import { writeCandidates } from "./geopackage.js";
import { report } from "../shared/report.js";

export async function exportRun(directory: string, dataset: DatasetInfo, run: Run): Promise<string> {
  if (run.datasetKey !== dataset.key || run.validation.length !== 26) {
    throw new Error("The current dataset must have a completed analysis of all 26 validation points.");
  }
  const output = resolve(directory);
  await mkdir(dirname(output), { recursive: true });
  const stage = await mkdtemp(join(dirname(output), "." + basename(output) + "-"));
  try {
    const { summary, validation, queue } = report(dataset, run);
    await Promise.all([
      writeFile(join(stage, "summary_metrics.csv"), summary, "utf8"),
      writeFile(join(stage, "validation_results.csv"), validation, "utf8"),
      writeFile(join(stage, "review_queue.geojson"), JSON.stringify(queue) + "\n", "utf8"),
    ]);
    writeCandidates(join(stage, "candidate_sites.gpkg"), join(dataset.path, sources.boundary), run.sites);
    if (await stat(output).then(() => true).catch(error => {
      if (error.code === "ENOENT") return false;
      throw error;
    })) throw new Error("An export folder with that name already exists. Choose a new folder.");
    await rename(stage, output);
    return output;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
