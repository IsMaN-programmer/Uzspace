import { DatabaseSync } from "node:sqlite";
import { areaOf, boundsOf } from "./geometry.js";
import type { Candidate, MultiPolygon, Position, Ring } from "../shared/model.js";

type Shape =
  | { type: "point"; point: Position }
  | { type: "lines"; lines: Ring[]; multi: boolean }
  | { type: "polygons"; polygons: MultiPolygon; multi: boolean };

export function openReadOnly(file: string): DatabaseSync {
  return new DatabaseSync(file, { readOnly: true });
}

export function decodeGeometry(blob: Uint8Array): Shape {
  const buffer = Buffer.from(blob.buffer, blob.byteOffset, blob.byteLength);
  if (buffer[0] !== 71 || buffer[1] !== 80) throw new Error("Invalid GeoPackage geometry");
  const envelopeLength = [0, 32, 48, 48, 64][(buffer[3] >> 1) & 7];
  if (envelopeLength === undefined) throw new Error("Unsupported GeoPackage envelope");
  let offset = 8 + envelopeLength;

  function read(): Shape {
    const little = buffer[offset++] === 1;
    const uint = () => {
      const number = little ? buffer.readUInt32LE(offset) : buffer.readUInt32BE(offset);
      offset += 4;
      return number;
    };
    const double = () => {
      const number = little ? buffer.readDoubleLE(offset) : buffer.readDoubleBE(offset);
      offset += 8;
      return number;
    };
    const point = (): Position => [double(), double()];
    const line = (): Ring => Array.from({ length: uint() }, point);
    switch (uint()) {
      case 1: return { type: "point", point: point() };
      case 2: return { type: "lines", lines: [line()], multi: false };
      case 3: return { type: "polygons", polygons: [Array.from({ length: uint() }, line)], multi: false };
      case 5: {
        const lines = Array.from({ length: uint() }, () => {
          const child = read();
          if (child.type !== "lines" || child.multi) throw new Error("Invalid MultiLineString");
          return child.lines[0];
        });
        return { type: "lines", lines, multi: true };
      }
      case 6: {
        const polygons = Array.from({ length: uint() }, () => {
          const child = read();
          if (child.type !== "polygons" || child.multi) throw new Error("Invalid MultiPolygon");
          return child.polygons[0];
        });
        return { type: "polygons", polygons, multi: true };
      }
      default: throw new Error("Unsupported geometry type in the Sentinel-2 data pack");
    }
  }
  return read();
}

function encodePolygons(polygons: MultiPolygon): Buffer {
  const size = 17 + polygons.reduce((sum, rings) =>
    sum + 9 + rings.reduce((bytes, ring) => bytes + 4 + ring.length * 16, 0), 0);
  const output = Buffer.allocUnsafe(size);
  output.write("GP", 0);
  output[2] = 0;
  output[3] = 1;
  output.writeInt32LE(32642, 4);
  let offset = 8;
  const uint = (value: number) => { offset = output.writeUInt32LE(value, offset); };
  const head = (type: number, count: number) => { output[offset++] = 1; uint(type); uint(count); };
  head(6, polygons.length);
  for (const rings of polygons) {
    head(3, rings.length);
    for (const ring of rings) {
      uint(ring.length);
      for (const [x, y] of ring) {
        offset = output.writeDoubleLE(x, offset);
        offset = output.writeDoubleLE(y, offset);
      }
    }
  }
  return output;
}

export function writeCandidates(file: string, referenceGpkg: string, sites: Candidate[]) {
  const reference = openReadOnly(referenceGpkg);
  const target = new DatabaseSync(file);
  try {
    const srs = reference.prepare("SELECT * FROM gpkg_spatial_ref_sys WHERE srs_id IN (-1, 0, 4326, 32642)").all();
    if (!srs.some(row => row.srs_id === 32642)) throw new Error("The data pack does not contain the UTM 42N definition.");
    target.exec(`
      PRAGMA application_id=1196444487;
      PRAGMA user_version=10200;
      PRAGMA foreign_keys=ON;
      BEGIN;
      CREATE TABLE gpkg_spatial_ref_sys (srs_name TEXT NOT NULL, srs_id INTEGER NOT NULL PRIMARY KEY,
        organization TEXT NOT NULL, organization_coordsys_id INTEGER NOT NULL, definition TEXT NOT NULL, description TEXT);
      CREATE TABLE gpkg_contents (table_name TEXT NOT NULL PRIMARY KEY, data_type TEXT NOT NULL,
        identifier TEXT UNIQUE, description TEXT DEFAULT '', last_change DATETIME NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        min_x DOUBLE, min_y DOUBLE, max_x DOUBLE, max_y DOUBLE, srs_id INTEGER,
        FOREIGN KEY (srs_id) REFERENCES gpkg_spatial_ref_sys(srs_id));
      CREATE TABLE gpkg_geometry_columns (table_name TEXT NOT NULL, column_name TEXT NOT NULL, geometry_type_name TEXT NOT NULL,
        srs_id INTEGER NOT NULL, z TINYINT NOT NULL, m TINYINT NOT NULL,
        PRIMARY KEY (table_name,column_name), UNIQUE (table_name),
        FOREIGN KEY (table_name) REFERENCES gpkg_contents(table_name),
        FOREIGN KEY (srs_id) REFERENCES gpkg_spatial_ref_sys(srs_id));
      CREATE TABLE candidate_sites (fid INTEGER PRIMARY KEY AUTOINCREMENT, geom MULTIPOLYGON NOT NULL,
        site_id TEXT NOT NULL UNIQUE, area_m2 REAL NOT NULL, priority_rank INTEGER NOT NULL, status TEXT NOT NULL,
        priority_reason TEXT NOT NULL, evidence_note TEXT NOT NULL, change_type TEXT NOT NULL, confidence TEXT NOT NULL,
        sensors_used TEXT NOT NULL, priority_score REAL NOT NULL);
    `);
    const insertCrs = target.prepare("INSERT INTO gpkg_spatial_ref_sys VALUES (?, ?, ?, ?, ?, ?)");
    for (const row of srs) insertCrs.run(row.srs_name, row.srs_id, row.organization, row.organization_coordsys_id, row.definition, row.description);
    const b = sites.length ? boundsOf(sites.flatMap(site => site.polygons)) : [null, null, null, null];
    target.prepare("INSERT INTO gpkg_contents(table_name,data_type,identifier,min_x,min_y,max_x,max_y,srs_id) VALUES ('candidate_sites','features','candidate_sites',?,?,?,?,32642)").run(...b);
    target.exec("INSERT INTO gpkg_geometry_columns VALUES ('candidate_sites','geom','MULTIPOLYGON',32642,0,0)");
    const insert = target.prepare("INSERT INTO candidate_sites(geom,site_id,area_m2,priority_rank,status,priority_reason,evidence_note," +
      "change_type,confidence,sensors_used,priority_score) VALUES (?,?,?,?,?,?,?,?,?,?,?)");
    for (const site of sites) {
      if (areaOf(site.polygons) < 1) throw new Error("Invalid exported candidate area");
      insert.run(encodePolygons(site.polygons), site.id, site.areaM2, site.rank, site.status, site.priorityReason, site.evidence,
        site.changeType, site.confidence, site.sensorsUsed, Math.round(site.metrics.score * 10000) / 10000);
    }
    target.exec("COMMIT");
  } finally {
    reference.close();
    target.close();
  }
}
