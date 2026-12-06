import type { Bounds, MultiPolygon, Position } from "./model.js";

export type ScanArea = { bounds: Bounds; before: string; after: string };
export type OnlineSite = { id: string; areaM2: number; location: Position; geometry: MultiPolygon };
export type OnlineResult = {
  request: ScanArea; dates: [string, string]; scenes: [string, string]; epsg: number;
  usable: number; areaKm2: number; sites: OnlineSite[]; images: [string, string];
};
export type OnlineJob = { status: "idle" } | { status: "running"; step: string } |
  { status: "error"; code: string } | { status: "ready"; result: OnlineResult };
export type Language = "en" | "ru" | "uz";
export type ChatMessage = { role: "user" | "assistant"; content: string };
export const onlineMaxSide = 5000;
export const onlineWindowDays = 5;
export const initialArea: Bounds = [69.444, 41.276, 69.467, 41.298];

export function sizeInMetres([w,s,e,n]: Bounds): [number,number] {
  return [(e-w)*111320*Math.cos((s+n)*Math.PI/360), (n-s)*111320];
}
export function validScanArea({ bounds, before, after }: ScanArea, latest = new Date().toISOString().slice(0,10)) {
  return validBounds(bounds) && before >= "2015-06-23" && after <= latest && before < after;
}

export function areaAround([longitude, latitude]: Position): Bounds {
  const dy = 800 / 111320;
  const dx = dy / Math.cos(latitude * Math.PI / 180);
  return [Math.max(-180, longitude - dx), Math.max(-79, latitude - dy),
    Math.min(180, longitude + dx), Math.min(83, latitude + dy)];
}

export function validBounds(bounds: Bounds) {
  const [w,s,e,n] = bounds;
  return w >= -180 && e <= 180 && s >= -79 && n <= 83 &&
    sizeInMetres(bounds).every(side => side >= 100 && side <= onlineMaxSide);
}
