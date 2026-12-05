import { mkdir, mkdtemp, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import type { DatasetInfo, Run } from "../shared/model.js";
import { sources } from "./dataset.js";
import { writeCandidates } from "./geopackage.js";
import { lonLat } from "./geometry.js";

function csv(rows: (string | number)[][]) {
  return rows.map(row => row.map(value => {
    const text = String(value);
    return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
  }).join(",")).join("\n") + "\n";
}

export async function exportRun(directory: string, dataset: DatasetInfo, run: Run): Promise<string> {
  if (run.datasetKey !== dataset.key || run.validation.length !== 26) {
    throw new Error("The current dataset must have a completed analysis of all 26 validation points.");
  }
  const output = resolve(directory);
  await mkdir(dirname(output), { recursive: true });
  const stage = await mkdtemp(join(dirname(output), "." + basename(output) + "-"));
  try {
    const summary = csv([
      ["metric", "value", "unit", "notes"],
      ["candidate_change_sites_count", run.sites.length, "count", "Minimum mapped area " + run.minimumAreaM2 + " m2" +
        (run.seasonal ? "; 2025 re-greening test (" + run.seasonal.mode + ") applied" : "")],
      ["candidate_change_total_area_m2", run.areaM2, "m2", "Computed in EPSG:32642"],
      ["candidate_change_total_area_ha", (run.areaM2 / 10000).toFixed(4), "ha", "Total area divided by 10000"],
      ["diag_supported_detections", count("Supported detection"), "count", "Reference construction_change / flagged"],
      ["diag_false_positives", count("False positive"), "count", "Reference unchanged / flagged"],
      ["diag_missed_changes", count("Missed change"), "count", "Reference construction_change / not flagged"],
      ["diag_correctly_unchanged", count("Correctly unchanged"), "count", "Reference unchanged / not flagged"],
      ["diag_uncertain_cases", count("Uncertain case"), "count", "Reference uncertain"],
    ]);
    const validation = csv([
      ["point_id", "suggested_label", "model_output", "category"],
      ...run.validation.map(point => [point.id, point.label, point.flagged ? "requires_review" : "not_flagged", point.category]),
    ]);
    const queue = {
      type: "FeatureCollection",
      features: run.sites.map(site => ({
        type: "Feature",
        id: site.id,
        geometry: { type: "MultiPolygon", coordinates: site.polygons.map(polygon => polygon.map(ring => ring.map(lonLat))) },
        properties: {
          site_id: site.id, lat: site.location[1], lon: site.location[0], area_m2: site.areaM2,
          period_1: dataset.beforeDate, period_2: dataset.afterDate, priority_rank: site.rank,
          priority_reason: site.priorityReason, status: site.status, evidence_note: site.evidence,
        },
      })),
    };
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

  function count(category: Run["validation"][number]["category"]) {
    return run.validation.filter(point => point.category === category).length;
  }
}
