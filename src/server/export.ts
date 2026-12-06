import { mkdir, mkdtemp, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { approvalText, builtContext, type DatasetInfo, type FieldResult, type Run } from "../shared/model.js";
import { sources } from "./dataset.js";
import { writeCandidates } from "./geopackage.js";
import { writeFieldPack } from "./fieldpack.js";
import { lonLat } from "./geometry.js";

function csv(rows: (string | number)[][]) {
  return rows.map(row => row.map(value => {
    const text = String(value);
    return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
  }).join(",")).join("\n") + "\n";
}

export async function exportRun(directory: string, dataset: DatasetInfo, run: Run, fieldResults: FieldResult[] = []): Promise<string> {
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
        (run.seasonal ? "; ranking uses the Apr-Jul 2025 re-greening layer" + (run.seasonal.followupFile ? " and Apr-Jul 2026 follow-up layer" : "") +
          " (mode " + run.seasonal.mode + (run.seasonal.mode === "rank" ? ", detection unchanged" : "") + ")" : "") +
        (run.radarFile ? "; Sentinel-1 VV change used as ranking evidence" : "")],
      ["candidate_change_total_area_m2", run.areaM2, "m2", "Computed in EPSG:32642"],
      ["candidate_change_total_area_ha", (run.areaM2 / 10000).toFixed(4), "ha", "Total area divided by 10000"],
      ["diag_supported_detections", count("Supported detection"), "count", "Reference construction_change / flagged"],
      ["diag_false_positives", count("False positive"), "count", "Reference unchanged / flagged"],
      ["diag_missed_changes", count("Missed change"), "count", "Reference construction_change / not flagged"],
      ["diag_correctly_unchanged", count("Correctly unchanged"), "count", "Reference unchanged / not flagged"],
      ["diag_uncertain_cases", count("Uncertain case"), "count", "Reference uncertain"],
      ["review_hotspots_count", run.sites.reduce((n, site) => n + (site.hotspots?.length ?? 0), 0), "count",
        "Where to start inside sites of 10 ha or more (up to 5 per site; review_hotspots.csv); guidance only, polygons unchanged"],
    ]);
    // Required columns first (point_id, suggested_label, model_output, category), then per-point detail.
    const validation = csv([
      ["point_id", "suggested_label", "model_output", "category", "site_id", "site_rank", "distance_to_nearest_site_m", "stratum"],
      ...run.validation.map(point => [point.id, point.label, point.flagged ? "requires_review" : "not_flagged", point.category,
        point.siteId ?? "", point.siteRank ?? "", point.distanceM, point.stratum]),
    ]);
    // Template columns (05_templates/review_queue_template.csv) in order, then the optional/explanatory ones.
    const extra = (site: Run["sites"][number]) => {
      const m = site.metrics;
      return {
        change_type: site.changeType, confidence: site.confidence, sensors_used: site.sensorsUsed,
        priority_score: +m.score.toFixed(4), structure_share: +m.structureShare.toFixed(3),
        seasonal_green_share: m.seasonalUsed ? +m.seasonalShare.toFixed(3) : "",
        crop_cycle_share_2025_2026: m.followupUsed ? +m.cropCycleShare.toFixed(3) : "",
        s1_vv_change_db: m.radarUsed && m.s1VvChange !== null ? +m.s1VvChange.toFixed(2) : "",
        radar_confirmed: m.radarUsed ? (m.radarConfirmed ? "yes" : "no") : "",
        hotspot_count: site.hotspots?.length ?? 0,
        built_2018_share: m.builtUsed && m.builtShare2018 != null ? m.builtShare2018.toFixed(3) : "",
        built_context: m.builtUsed && m.builtShare2018 != null ? builtContext(m.builtShare2018) : "",
        ndvi_2023: +m.ndvi2023.toFixed(3), ndvi_2025: +m.ndvi2025.toFixed(3), visible_change: +m.dVis.toFixed(4),
        bsi_2025: +m.bsi2025.toFixed(3), road_distance_m: Math.round(m.roadDistanceM), road_class: m.roadClass ?? "",
      };
    };
    const header = ["site_id", "lat", "lon", "area_m2", "period_1", "period_2", "priority_rank", "priority_reason", "status", "evidence_note"];
    const queueCsv = csv([
      [...header, ...(run.sites.length ? Object.keys(extra(run.sites[0])) : [])],
      ...run.sites.map(site => [site.id, site.location[1].toFixed(6), site.location[0].toFixed(6), site.areaM2,
        dataset.beforeDate, dataset.afterDate, site.rank, site.priorityReason, site.status, site.evidence,
        ...Object.values(extra(site))]),
    ]);
    // Review hotspots inside large sites (guidance only; the site polygons are unchanged).
    // Optional extension: check against SYNTHETIC approval records (demo data, not real records).
    const approvalsCsv = run.approvals ? csv([
      ["site_id", "priority_rank", "data_label", "synthetic_match", "synthetic_overlap_share", "synthetic_record_ids", "note", "status"],
      ...run.sites.map(site => [site.id, site.rank, "SYNTHETIC", site.approval?.match ?? "none", (site.approval?.share ?? 0).toFixed(3),
        site.approval?.ids.join(" ") ?? "", (site.approval ? approvalText(site.approval) : "No SYNTHETIC record overlaps the site.") +
          " Demo data only; status stays requires_review.", site.status]),
    ]) : null;
    const hotspotsCsv = csv([
      ["site_id", "site_rank", "hotspot", "lat", "lon", "area_m2", "bright_non_soil_share", "not_crop_cycle_share", "s1_vv_change_db", "signals"],
      ...run.sites.flatMap(site => (site.hotspots ?? []).map(h => [site.id, site.rank, h.rank, h.location[1].toFixed(6), h.location[0].toFixed(6),
        h.areaM2, h.structureShare.toFixed(3), h.persistentShare === null ? "" : h.persistentShare.toFixed(3),
        h.radarVv === null ? "" : h.radarVv.toFixed(2), h.signals])),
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
          priority_reason: site.priorityReason, status: site.status, evidence_note: site.evidence, ...extra(site),
        },
      })),
    };
    await Promise.all([
      writeFile(join(stage, "summary_metrics.csv"), summary, "utf8"),
      writeFile(join(stage, "validation_results.csv"), validation, "utf8"),
      writeFile(join(stage, "review_queue.geojson"), JSON.stringify(queue) + "\n", "utf8"),
      writeFile(join(stage, "review_queue.csv"), queueCsv, "utf8"),
      writeFile(join(stage, "review_hotspots.csv"), hotspotsCsv, "utf8"),
      ...(approvalsCsv ? [writeFile(join(stage, "approval_matching_SYNTHETIC.csv"), approvalsCsv, "utf8")] : []),
      ...(fieldResults.length ? [writeFile(join(stage, "field_results.csv"), csv([
        ["point_id", "site_id", "visited_utc", "observed", "gnss_service", "osnma_authenticated", "horizontal_accuracy_m",
          "recorded_distance_to_site_m", "photo_refs", "inspection_notes", "data_label", "status"],
        ...fieldResults.map(r => [r.pointId, r.siteId, r.visitedUtc, r.observed, r.gnssService ?? "", r.osnmaAuthenticated,
          r.accuracyM ?? "", r.distanceM, r.photoRefs ?? "", r.notes ?? "", r.demo ? "DEMO" : "", "requires_review"]),
      ]), "utf8")] : []),
    ]);
    writeCandidates(join(stage, "candidate_sites.gpkg"), join(dataset.path, sources.boundary), run.sites);
    // Field inspection pack for the top of the queue (GPX, GeoJSON form, printable checklist).
    await writeFieldPack(join(stage, "field_pack"), dataset, run);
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
