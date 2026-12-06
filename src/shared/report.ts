import type { DatasetInfo, Run } from "./model.js";
import { lonLat } from "../server/geometry.js";

function csv(rows: (string | number)[][]) {
  return rows.map(row => row.map(value => {
    const text = String(value);
    return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
  }).join(",")).join("\n") + "\n";
}

export function report(dataset: DatasetInfo, run: Run) {
  const summary = csv([
    ["metric", "value", "unit", "notes"],
    ["candidate_change_sites_count", run.sites.length, "count", "Minimum mapped area " + run.minimumAreaM2 + " m2"],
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
        field_like: Boolean(site.fieldLike),
      },
    })),
  };
  return {summary, validation, queue};

  function count(category: Run["validation"][number]["category"]) {
    return run.validation.filter(point => point.category === category).length;
  }
}
