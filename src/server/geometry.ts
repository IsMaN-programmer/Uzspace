import proj4 from "proj4";
import type { Bounds, MultiPolygon, Position, Ring } from "../shared/model.js";

const toWgs84 = proj4("+proj=utm +zone=42 +datum=WGS84 +units=m +no_defs", "EPSG:4326");
export function lonLat(point: Position): Position {
  const [lon, lat] = toWgs84.forward(point);
  return [lon, lat];
}

export function boundsOf(polygons: MultiPolygon): Bounds {
  let left = Infinity, bottom = Infinity, right = -Infinity, top = -Infinity;
  for (const polygon of polygons) for (const ring of polygon) for (const [x, y] of ring) {
    left = Math.min(left, x);
    bottom = Math.min(bottom, y);
    right = Math.max(right, x);
    top = Math.max(top, y);
  }
  return [left, bottom, right, top];
}

function ringArea(ring: Ring) {
  const [ox, oy] = ring[0];
  let twiceArea = 0;
  for (let i = 1; i < ring.length; i++) {
    const [ax, ay] = ring[i - 1];
    const [bx, by] = ring[i];
    twiceArea += (ax - ox) * (by - oy) - (bx - ox) * (ay - oy);
  }
  return Math.abs(twiceArea) / 2;
}

export function areaOf(polygons: MultiPolygon): number {
  return polygons.reduce((sum, [exterior, ...holes]) =>
    sum + ringArea(exterior) - holes.reduce((area, hole) => area + ringArea(hole), 0), 0);
}

function ringContains([x, y]: Position, ring: Ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[i];
    const [bx, by] = ring[j];
    if ((ay > y) !== (by > y) && x < ax + (bx - ax) * (y - ay) / (by - ay)) inside = !inside;
  }
  return inside;
}

export function contains(point: Position, geometry: MultiPolygon): boolean {
  return geometry.some(([outer, ...holes]) => ringContains(point, outer) && !holes.some(hole => ringContains(point, hole)));
}

export function withinDistance(point: Position, geometry: MultiPolygon, meters: number): boolean {
  if (contains(point, geometry)) return true;
  const [x, y] = point;
  for (const polygon of geometry) for (const ring of polygon) {
    for (let i = 1; i < ring.length; i++) {
      const [ax, ay] = ring[i - 1];
      const [bx, by] = ring[i];
      const dx = bx - ax, dy = by - ay;
      const lengthSquared = dx * dx + dy * dy;
      const t = lengthSquared ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / lengthSquared)) : 0;
      if ((x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2 <= meters ** 2) return true;
    }
  }
  return false;
}

// Cheap lower bound used to skip the full segment scan for roads whose bounding box
// is already farther than the closest match found so far.
export function distanceToBounds(point: Position, bounds: Bounds): number {
  const [x, y] = point;
  const [left, bottom, right, top] = bounds;
  const dx = Math.max(left - x, 0, x - right);
  const dy = Math.max(bottom - y, 0, y - top);
  return Math.sqrt(dx * dx + dy * dy);
}

export function distanceToLines(point: Position, lines: Ring[]): number {
  const [x, y] = point;
  let best = Infinity;
  for (const ring of lines) for (let i = 1; i < ring.length; i++) {
    const [ax, ay] = ring[i - 1];
    const [bx, by] = ring[i];
    const dx = bx - ax, dy = by - ay;
    const lengthSquared = dx * dx + dy * dy;
    const t = lengthSquared ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / lengthSquared)) : 0;
    const distance = Math.hypot(x - ax - t * dx, y - ay - t * dy);
    if (distance < best) best = distance;
  }
  return best;
}

export function perimeterOf(polygons: MultiPolygon): number {
  let total = 0;
  for (const polygon of polygons) for (const ring of polygon) {
    for (let i = 1; i < ring.length; i++) total += Math.hypot(ring[i][0] - ring[i - 1][0], ring[i][1] - ring[i - 1][1]);
  }
  return total;
}
