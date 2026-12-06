import proj4 from "proj4";
import type { Bounds, MultiPolygon, Position, Ring } from "../shared/model.js";

const toWgs84 = proj4("+proj=utm +zone=42 +datum=WGS84 +units=m +no_defs", "EPSG:4326");
export function lonLat(point: Position): Position {
  const [lon, lat] = toWgs84.forward(point);
  return [lon, lat];
}

export function projected(point: Position): Position {
  const [x, y] = toWgs84.inverse(point);
  return [x, y];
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

// Pixel polygons joined only through a corner can produce rings that touch at a single vertex
// ("interior is disconnected" in OGC/GEOS terms). Such corners get a 1 mm notch into the hole (or into
// a self-touching shell's own lobe), so rings no longer touch. Area changes by under 0.001 m2 and the
// reported areas are computed before this step.
export function separateTouchingRings(polygons: MultiPolygon, epsilon = 0.001): MultiPolygon {
  return polygons.map(polygon => {
    const seen = new Map<string, number>();
    for (const ring of polygon) for (let i = 0; i < ring.length - 1; i++) {
      const key = ring[i][0] + "," + ring[i][1];
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
    if (![...seen.values()].some(count => count > 1)) return polygon;
    return polygon.map((ring, ringIndex) => {
      const n = ring.length - 1;
      let twiceArea = 0;
      for (let i = 0; i < n; i++) twiceArea += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
      const out: Position[] = [];
      const toward = (from: Position, to: Position, d: number): Position => {
        const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
        return [from[0] + d * (to[0] - from[0]) / length, from[1] + d * (to[1] - from[1]) / length];
      };
      for (let i = 0; i < n; i++) {
        const prev = ring[(i - 1 + n) % n], next = ring[(i + 1) % n], p = ring[i];
        const cross = (p[0] - prev[0]) * (next[1] - p[1]) - (p[1] - prev[1]) * (next[0] - p[0]);
        const convex = Math.sign(cross) === Math.sign(twiceArea);
        // Notch hole corners, and convex shell corners (a shell touching itself). A shell corner that
        // touches a hole is reflex and stays put; notching the hole side alone separates the two rings.
        if ((seen.get(p[0] + "," + p[1]) ?? 0) < 2 || cross === 0 || (ringIndex === 0 && !convex)) { out.push([p[0], p[1]]); continue; }
        // Replace the shared corner by a tiny notch: two points 2 mm along its edges and one point
        // 1 mm into the ring's own region, so only a sub-mm2 triangle changes (long edges stay put).
        let dx = (prev[0] + next[0]) / 2 - p[0], dy = (prev[1] + next[1]) / 2 - p[1];
        if (!convex) { dx = -dx; dy = -dy; }  // reflex corner: the ring's own region lies opposite
        const length = Math.hypot(dx, dy);
        out.push(toward(p, prev, 2 * epsilon), [p[0] + epsilon * dx / length, p[1] + epsilon * dy / length], toward(p, next, 2 * epsilon));
      }
      out.push(out[0]);
      return out;
    });
  });
}
