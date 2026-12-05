import { existsSync } from "node:fs";
import { join } from "node:path";
import clipping from "polygon-clipping";
import type { ApprovalCheck, ApprovalRecord, Bounds, Candidate, MultiPolygon } from "../shared/model.js";
import { areaOf, boundsOf } from "./geometry.js";
import { decodeGeometry, openReadOnly } from "./geopackage.js";
import { layersDirectory } from "./seasonal.js";

// OPTIONAL EXTENSION, SYNTHETIC DATA ONLY. The challenge supplies no real approval records; the brief
// allows SYNTHETIC records for a workflow demonstration. This check never changes status
// (always requires_review), rank, score or any submission metric, and a missing or unmatched record is
// never evidence that a site is unpermitted.
export const approvalsFile = "approvals_SYNTHETIC.gpkg";
const COVERED = 0.8, PARTIAL = 0.05;

export function readApprovals(): { path: string; records: ApprovalRecord[] } | null {
  const path = join(layersDirectory(), approvalsFile);
  if (!existsSync(path)) return null;
  const db = openReadOnly(path);
  try {
    const rows = db.prepare(
      "SELECT geom, record_id, data_label, approved_use, issued, valid_until FROM approvals_SYNTHETIC ORDER BY record_id"
    ).all();
    const records = rows.map(row => {
      if (String(row.data_label) !== "SYNTHETIC") throw new Error("Approval records must be labelled SYNTHETIC.");
      if (!(row.geom instanceof Uint8Array)) throw new Error("Invalid approval geometry.");
      const shape = decodeGeometry(row.geom);
      if (shape.type !== "polygons") throw new Error("Expected polygon approval records.");
      return { id: String(row.record_id), use: String(row.approved_use), issued: String(row.issued),
        validUntil: String(row.valid_until), polygons: shape.polygons, bounds: boundsOf(shape.polygons) };
    });
    return { path, records };
  } finally {
    db.close();
  }
}

const overlaps = (a: Bounds, b: Bounds) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

// Share of each site covered by SYNTHETIC records valid during the observation period
// (issued on or before period 2 and still valid on period 1).
export function checkApprovals(sites: Candidate[], records: ApprovalRecord[], period1: string, period2: string) {
  const valid = (r: ApprovalRecord) => r.issued <= period2 && r.validUntil >= period1;
  for (const site of sites) {
    const near = records.filter(r => overlaps(r.bounds, site.bounds));
    const covering = (list: ApprovalRecord[]) => {
      const hits: string[] = [];
      let shapes: MultiPolygon[] = [];
      for (const r of list) {
        const part = clipping.intersection(site.polygons, r.polygons) as MultiPolygon;
        if (part.length && areaOf(part) > 1) { hits.push(r.id); shapes.push(part); }
      }
      if (!shapes.length) return { share: 0, ids: hits };
      const merged = shapes.length === 1 ? shapes[0] : clipping.union(shapes[0], ...shapes.slice(1)) as MultiPolygon;
      shapes = [];
      return { share: Math.min(1, areaOf(merged) / site.areaM2), ids: hits };
    };
    const inPeriod = covering(near.filter(valid));
    const later = covering(near.filter(r => !valid(r)));
    let check: ApprovalCheck;
    if (inPeriod.share >= COVERED) check = { match: "covered", share: inPeriod.share, ids: inPeriod.ids };
    else if (inPeriod.share >= PARTIAL) check = { match: "partial", share: inPeriod.share, ids: inPeriod.ids };
    else if (later.share >= PARTIAL) check = { match: "outside_period", share: later.share, ids: later.ids };
    else check = { match: "none", share: inPeriod.share, ids: [] };
    site.approval = check;
  }
}
