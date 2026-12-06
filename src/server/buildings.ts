import { join } from "node:path";
import { sources } from "./dataset.js";
import { boundsOf } from "./geometry.js";
import { decodeGeometry, openReadOnly } from "./geopackage.js";
import type { Bounds, DatasetInfo, MultiPolygon, Polygon } from "../shared/model.js";

export function visitBuildings(dataset: DatasetInfo, visit: (polygon: Polygon) => void, bounds?: Bounds) {
  const layers = [
    { file: join(dataset.path, sources.buildings), table: "osm_buildings" },
  ];
  if (dataset.context?.buildings) layers.push({
    file: join(dataset.context.path, "buildings-extra.sqlite"), table: "building_footprints",
  });
  for (const { file, table } of layers) {
    const db = openReadOnly(file);
    try {
      const index = "rtree_" + table + "_geom";
      const indexed = bounds && db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(index);
      const [west, south, east, north] = bounds ?? [-Infinity, -Infinity, Infinity, Infinity];
      const rows = indexed
        ? db.prepare(`SELECT feature.geom FROM ${index} AS bounds
            JOIN ${table} AS feature ON feature.fid = bounds.id
            WHERE bounds.minx <= ? AND bounds.maxx >= ? AND bounds.miny <= ? AND bounds.maxy >= ?`)
          .iterate(east, west, north, south)
        : db.prepare("SELECT geom FROM " + table).iterate();
      for (const { geom } of rows) {
        if (!(geom instanceof Uint8Array)) continue;
        const shape = decodeGeometry(geom);
        if (shape.type !== "polygons") continue;
        for (const polygon of shape.polygons) {
          if (bounds && (!indexed || shape.multi)) {
            const [left, bottom, right, top] = boundsOf([polygon]);
            if (right < west || left > east || top < south || bottom > north) continue;
          }
          visit(polygon);
        }
      }
    } finally {
      db.close();
    }
  }
}

export function readBuildingFootprints(dataset: DatasetInfo, bounds: Bounds): MultiPolygon {
  const footprints: MultiPolygon = [];
  visitBuildings(dataset, polygon => footprints.push(polygon), bounds);
  return footprints;
}
