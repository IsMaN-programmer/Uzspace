import L from "leaflet";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { osmTile } from "./platform.js";

type VectorLayers = { roads: boolean; buildings: boolean };

function traceLayer(context: CanvasRenderingContext2D, tile: VectorTile, layerName: string, size: number) {
  const layer = tile.layers[layerName];
  if (!layer) return false;
  const scale = size / layer.extent;
  context.beginPath();
  for (let index = 0; index < layer.length; index++) {
    const feature = layer.feature(index);
    for (const path of feature.loadGeometry()) {
      if (!path.length) continue;
      const [first, ...rest] = path;
      context.moveTo(first.x * scale, first.y * scale);
      for (const point of rest) context.lineTo(point.x * scale, point.y * scale);
      if (feature.type === 3) context.closePath();
    }
  }
  return true;
}

export class OsmLayer extends L.GridLayer {
  private readonly downloads = new WeakMap<HTMLElement, AbortController>();

  constructor(private readonly layers: VectorLayers) {
    super({
      tileSize: 256, minZoom: 12, maxNativeZoom: 14, maxZoom: 17, updateWhenIdle: true,
      keepBuffer: 0, noWrap: true, zIndex: 20, className: "atlas-osm-grid",
    });
    this.on("tileunload", (event: L.TileEvent) => this.downloads.get(event.tile)?.abort());
  }

  createTile(coords: L.Coords, done: L.DoneCallback) {
    const canvas = document.createElement("canvas");
    const size = this.getTileSize().x;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = canvas.height = Math.ceil(size * ratio);
    const controller = new AbortController();
    this.downloads.set(canvas, controller);
    const url = osmTile(coords.z, coords.x, coords.y);
    void fetch(url, { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error("Unable to load OpenStreetMap tile.");
      const tile = new VectorTile(new Pbf(new Uint8Array(await response.arrayBuffer())));
      if (controller.signal.aborted) return;
      const context = canvas.getContext("2d")!;
      context.scale(ratio, ratio);
      if (this.layers.buildings && traceLayer(context, tile, "buildings", size)) {
        context.fillStyle = "rgba(154, 137, 210, 0.62)";
        context.fill("evenodd");
      }
      if (this.layers.roads && traceLayer(context, tile, "streets", size)) {
        context.lineJoin = "round";
        context.lineCap = "round";
        context.strokeStyle = "rgba(22, 45, 64, 0.75)";
        context.lineWidth = 2.6;
        context.stroke();
        context.strokeStyle = "rgba(226, 238, 251, 0.94)";
        context.lineWidth = 1.4;
        context.stroke();
      }
      done(undefined, canvas);
    }).catch(error => {
      if (!controller.signal.aborted) done(error, canvas);
    });
    return canvas;
  }
}
