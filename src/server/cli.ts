import { resolve } from "node:path";
import { analyze } from "./analysis.js";
import { inspectDataset } from "./dataset.js";
import { exportRun } from "./export.js";
import { buildPreview } from "./preview.js";

try {
  const [action, root, target] = process.argv.slice(2);
  if (!root || (action !== "development" && !target) ||
      (action !== "preview" && action !== "analyze" && action !== "development")) {
    throw new Error("Usage: node dist/server/cli.js <preview|analyze|development> <dataset path> [new output folder]");
  }
  const dataset = await inspectDataset(root);
  if (action === "preview") {
    await buildPreview(dataset, resolve(target));
  } else {
    const run = await analyze(dataset, step => console.error(step), action === "development" ? "development" : "validation");
    if (action === "analyze") await exportRun(target, dataset, run);
    console.log(JSON.stringify({
      sites: run.sites.length, likelyFieldChanges: run.seasonal?.length ?? 0, areaM2: run.areaM2,
      diagnostic: run.validation.reduce<Record<string, number>>((totals, point) => {
        totals[point.category] = (totals[point.category] ?? 0) + 1;
        return totals;
      }, {}),
      ...(action === "development" ? { development: run.validation.map(({id, label, flagged}) => ({id, label, flagged})) } : {}),
    }, null, 2));
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
