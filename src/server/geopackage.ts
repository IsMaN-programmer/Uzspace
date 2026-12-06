import { DatabaseSync } from "node:sqlite";
import { areaOf, boundsOf } from "./geometry.js";
import type { Candidate } from "../shared/model.js";
import { candidateSchema, encodePolygons } from "../shared/geopackage.js";
export { decodeGeometry, encodePolygons } from "../shared/geopackage.js";

export function openReadOnly(file: string): DatabaseSync {
  return new DatabaseSync(file, { readOnly: true });
}

export function writeCandidates(file: string, referenceGpkg: string, sites: Candidate[]) {
  const reference = openReadOnly(referenceGpkg);
  const target = new DatabaseSync(file);
  try {
    const srs = reference.prepare("SELECT * FROM gpkg_spatial_ref_sys WHERE srs_id IN (-1, 0, 4326, 32642)").all();
    if (!srs.some(row => row.srs_id === 32642)) throw new Error("The data pack does not contain the UTM 42N definition.");
    target.exec(candidateSchema);
    const insertCrs = target.prepare("INSERT INTO gpkg_spatial_ref_sys VALUES (?, ?, ?, ?, ?, ?)");
    for (const row of srs) insertCrs.run(row.srs_name, row.srs_id, row.organization, row.organization_coordsys_id, row.definition, row.description);
    const b = sites.length ? boundsOf(sites.flatMap(site => site.polygons)) : [null, null, null, null];
    target.prepare("INSERT INTO gpkg_contents(table_name,data_type,identifier,min_x,min_y,max_x,max_y,srs_id) VALUES ('candidate_sites','features','candidate_sites',?,?,?,?,32642)").run(...b);
    target.exec("INSERT INTO gpkg_geometry_columns VALUES ('candidate_sites','geom','MULTIPOLYGON',32642,0,0)");
    const insert = target.prepare("INSERT INTO candidate_sites(geom,site_id,area_m2,priority_rank,status,priority_reason,evidence_note,field_like) VALUES (?,?,?,?,?,?,?,?)");
    for (const site of sites) {
      if (areaOf(site.polygons) < 1) throw new Error("Invalid exported candidate area");
      insert.run(encodePolygons(site.polygons), site.id, site.areaM2, site.rank, site.status,
        site.priorityReason, site.evidence, Number(Boolean(site.fieldLike)));
    }
    target.exec("COMMIT");
  } finally {
    reference.close();
    target.close();
  }
}
