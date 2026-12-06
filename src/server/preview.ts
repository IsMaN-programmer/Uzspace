import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PNG } from "pngjs";
import type { DatasetInfo, Grid, Ring } from "../shared/model.js";
import { previewRevision } from "../shared/model.js";
import { visitBuildings } from "./buildings.js";
import { readRaster, sources } from "./dataset.js";
import { decodeGeometry, openReadOnly } from "./geopackage.js";

import { displayReflectance } from "../shared/reflectance.js";
export { displayReflectance } from "../shared/reflectance.js";

const previewWidth = 1500;
function previewImage(grid: Grid) {
  return new PNG({ width: previewWidth, height: Math.round(grid.height * previewWidth / grid.width) });
}

function renderRgb(values: Uint16Array, grid: Grid) {
  const png = new PNG({ width: grid.width, height: grid.height });
  const lut = Uint8Array.from({ length: 65536 }, (_, value) => displayReflectance(value));
  for (let p = 0; p < grid.width * grid.height; p++) {
    const offset = p * 6, dst = p * 4;
    const present = values[offset] !== 65535 && values[offset + 1] !== 65535 && values[offset + 2] !== 65535;
    png.data[dst] = present ? lut[values[offset + 2]] : 238;
    png.data[dst + 1] = present ? lut[values[offset + 1]] : 241;
    png.data[dst + 2] = present ? lut[values[offset]] : 248;
    png.data[dst + 3] = 255;
  }
  return PNG.sync.write(png, { colorType: 2 });
}

function paintLines(png: PNG, grid: Grid, lines: Ring[], color: [number, number, number, number]) {
  function paint(x: number, y: number) {
    if (x >= 0 && x < png.width && y >= 0 && y < png.height) {
      const i = (y * png.width + x) * 4;
      png.data[i] = color[0]; png.data[i + 1] = color[1]; png.data[i + 2] = color[2]; png.data[i + 3] = color[3];
    }
  }
  const sx = png.width / (grid.width * grid.pixel), sy = png.height / (grid.height * grid.pixel);
  for (const line of lines) for (let i = 1; i < line.length; i++) {
    const ax = Math.round((line[i - 1][0] - grid.west) * sx), ay = Math.round((grid.north - line[i - 1][1]) * sy);
    const bx = Math.round((line[i][0] - grid.west) * sx), by = Math.round((grid.north - line[i][1]) * sy);
    const steps = Math.max(Math.abs(bx - ax), Math.abs(by - ay), 1);
    for (let p = 0; p <= steps; p++) paint(Math.round(ax + (bx - ax) * p / steps), Math.round(ay + (by - ay) * p / steps));
  }
}

function renderContext(dataset: DatasetInfo, kind: "roads" | "buildings") {
  const png = previewImage(dataset.grid);
  if (kind === "buildings") {
    visitBuildings(dataset, polygon => paintLines(png, dataset.grid, polygon, [218, 202, 250, 160]));
  } else {
    const db = openReadOnly(join(dataset.path, sources.roads));
    try {
      for (const { geom } of db.prepare("SELECT geom FROM osm_roads WHERE is_drivable = 1").iterate()) {
        if (!(geom instanceof Uint8Array)) continue;
        const shape = decodeGeometry(geom);
        if (shape.type === "lines") paintLines(png, dataset.grid, shape.lines, [235, 241, 249, 135]);
      }
    } finally {
      db.close();
    }
  }
  return PNG.sync.write(png);
}

export function previewKey(dataset: DatasetInfo) {
  return `${dataset.key}:${previewRevision}:${dataset.context?.buildings ? "supplemented" : "osm"}`;
}

export async function buildPreview(dataset: DatasetInfo, target: string) {
  await mkdir(target, { recursive: true });
  for (const source of ["before", "after"] as const) {
    const values = await readRaster(join(dataset.path, sources[source]), 6, dataset.grid);
    await writeFile(join(target, source + ".png"), renderRgb(values, dataset.grid));
  }
  for (const kind of ["roads", "buildings"] as const) await writeFile(join(target, kind + ".png"), renderContext(dataset, kind));
  await writeFile(join(target, "dataset-key.txt"), previewKey(dataset), "utf8");
}
