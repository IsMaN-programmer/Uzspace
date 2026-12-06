import type { MultiPolygon, Position, Ring } from "./model.js";

type Shape =
  | { type: "point"; point: Position }
  | { type: "lines"; lines: Ring[]; multi: boolean }
  | { type: "polygons"; polygons: MultiPolygon; multi: boolean };

export function decodeGeometry(blob: Uint8Array): Shape {
  const buffer = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  if (blob[0] !== 71 || blob[1] !== 80) throw new Error("Invalid GeoPackage geometry");
  const envelopeLength = [0, 32, 48, 48, 64][(blob[3] >> 1) & 7];
  if (envelopeLength === undefined) throw new Error("Unsupported GeoPackage envelope");
  let offset = 8 + envelopeLength;

  function read(depth = 0): Shape {
    if (depth > 1) throw new Error("Unsupported nested geometry.");
    const little = blob[offset++] === 1;
    const uint = () => {
      const number = buffer.getUint32(offset, little);
      offset += 4;
      return number;
    };
    const double = () => {
      const number = buffer.getFloat64(offset, little);
      offset += 8;
      return number;
    };
    const length = (minimumBytes: number) => {
      const length = uint();
      if (length > (blob.length - offset) / minimumBytes) throw new Error("Invalid GeoPackage geometry length.");
      return length;
    };
    const point = (): Position => [double(), double()];
    const line = (): Ring => Array.from({ length: length(16) }, point);
    switch (uint()) {
      case 1: return { type: "point", point: point() };
      case 2: return { type: "lines", lines: [line()], multi: false };
      case 3: return { type: "polygons", polygons: [Array.from({ length: length(4) }, line)], multi: false };
      case 5: {
        const lines = Array.from({ length: length(9) }, () => {
          const child = read(depth + 1);
          if (child.type !== "lines" || child.multi) throw new Error("Invalid MultiLineString");
          return child.lines[0];
        });
        return { type: "lines", lines, multi: true };
      }
      case 6: {
        const polygons = Array.from({ length: length(9) }, () => {
          const child = read(depth + 1);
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

export function encodePolygons(polygons: MultiPolygon): Uint8Array<ArrayBuffer> {
  const size = 17 + polygons.reduce((sum, rings) =>
    sum + 9 + rings.reduce((bytes, ring) => bytes + 4 + ring.length * 16, 0), 0);
  const output = new Uint8Array(size);
  const view = new DataView(output.buffer);
  output.set([71, 80]);
  output[2] = 0;
  output[3] = 1;
  view.setInt32(4, 32642, true);
  let offset = 8;
  const uint = (value: number) => { view.setUint32(offset, value, true); offset += 4; };
  const head = (type: number, count: number) => { output[offset++] = 1; uint(type); uint(count); };
  head(6, polygons.length);
  for (const rings of polygons) {
    head(3, rings.length);
    for (const ring of rings) {
      uint(ring.length);
      for (const [x, y] of ring) {
        view.setFloat64(offset, x, true);
        view.setFloat64(offset + 8, y, true);
        offset += 16;
      }
    }
  }
  return output;
}

export const candidateSchema = `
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
  priority_reason TEXT NOT NULL, evidence_note TEXT NOT NULL, field_like BOOLEAN NOT NULL);
`;
