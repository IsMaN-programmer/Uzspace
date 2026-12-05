import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent, WheelEvent } from "react";
import { contains } from "../server/geometry.js";
import type { Bounds, Candidate, DatasetInfo, MultiPolygon, Position, Run, Validation } from "../shared/model.js";
import { date, Icon, number, previewUrl } from "./ui.js";

export type Layer = "boundary" | "sites" | "roads" | "buildings" | "approvals";
export type Layers = Record<Layer, boolean>;
export type Focus = { point: Position; bounds?: Bounds; reference?: Validation };

export function LayerPanel({ layers, toggle, synthetic = false }: { layers: Layers; toggle: (name: Layer) => void; synthetic?: boolean }) {
  const rows = [
    { key: "boundary", name: "Pilot boundary", icon: "boundary" }, { key: "sites", name: "Candidate sites", icon: "layers" },
    { key: "roads", name: "Roads", icon: "roads" }, { key: "buildings", name: "Buildings", icon: "buildings" },
    ...(synthetic ? [{ key: "approvals", name: "SYNTHETIC approvals", icon: "layers" }] as const : []),
  ] as const;
  return <aside className="layers">
    <div className="pane-title">Layers</div>
    <div className="layer-body">
      {rows.map(row => <label className="layer" key={row.key}>
        <input type="checkbox" checked={layers[row.key]} onChange={() => toggle(row.key)} />
        <Icon name={row.icon} /><span>{row.name}</span><i className={"swatch " + row.key} aria-hidden="true" />
      </label>)}
      <div className="mini-heading">Imagery</div>
      <div className="sensor"><Icon name="satellite" /> Sentinel-2B</div>
      <div className="sensor"><Icon name="grid" /> 10 m</div>
    </div>
  </aside>;
}

type Camera = { x: number; y: number; zoom: number };
type CompareMode = "Before" | "Compare" | "After";
type Palette = "true" | "swir";
const limit = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
const maxZoom = 20;

export function MapSurface({ dataset, ready, run, selected, focus, layers, onSelect }: {
  dataset: DatasetInfo; ready: boolean; run: Run | null; selected: Candidate | null;
  focus: Focus | null; layers: Layers; onSelect: (site: Candidate) => void;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; y: number; camera: Camera; scale: number } | null>(null);
  const splitDrag = useRef(false);
  const lastFocus = useRef<Focus | null>(null);
  const grid = dataset.grid;
  const initialCamera = { x: grid.width / 2, y: grid.height / 2, zoom: 1 };
  const [size, setSize] = useState({ width: 1, height: 1 });
  const [camera, setCamera] = useState<Camera>(initialCamera);
  const [mode, setMode] = useState<CompareMode>("Compare");
  const [split, setSplit] = useState(50);
  const [palette, setPalette] = useState<Palette>("true");
  const image = (side: "before" | "after") => previewUrl(dataset, palette === "swir" ? side + "_swir" : side);
  const minimumScale = Math.max(size.width / grid.width, size.height / grid.height);

  function keepInFrame(next: Camera): Camera {
    const scale = minimumScale * next.zoom;
    const halfWidth = Math.min(grid.width / 2, size.width / (2 * scale));
    const halfHeight = Math.min(grid.height / 2, size.height / (2 * scale));
    // Once zoomed in, the view may pan up to half a screen past the image edge, so a site on the edge can be centred.
    const keep = 1 - limit(next.zoom - 1, 0, 1);
    return { zoom: next.zoom, x: limit(next.x, halfWidth * keep, grid.width - halfWidth * keep),
      y: limit(next.y, halfHeight * keep, grid.height - halfHeight * keep) };
  }

  const visibleCamera = keepInFrame(camera);
  const scale = minimumScale * visibleCamera.zoom;
  const px = size.width / 2 - visibleCamera.x * scale;
  const py = size.height / 2 - visibleCamera.y * scale;
  const toScreen = useCallback(([x, y]: Position): Position =>
    [px + (x - grid.west) / grid.pixel * scale, py + (grid.north - y) / grid.pixel * scale],
  [px, py, grid.west, grid.north, grid.pixel, scale]);
  const toWorld = (x: number, y: number): Position =>
    [grid.west + (x - px) / scale * grid.pixel, grid.north - (y - py) / scale * grid.pixel];

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    setSize({ width: Math.max(1, element.clientWidth), height: Math.max(1, element.clientHeight) });
    const observer = new ResizeObserver(([entry]) => setSize({
      width: Math.max(1, entry.contentRect.width), height: Math.max(1, entry.contentRect.height),
    }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (!focus || lastFocus.current === focus || size.width <= 1 || size.height <= 1) return;
    lastFocus.current = focus;
    const x = (focus.point[0] - grid.west) / grid.pixel;
    const y = (grid.north - focus.point[1]) / grid.pixel;
    const extent = focus.bounds ? Math.max(focus.bounds[2] - focus.bounds[0], focus.bounds[3] - focus.bounds[1], 100) : 140;
    const zoom = limit(Math.min(size.width, size.height) * grid.pixel / (extent * minimumScale * 3.5), 1, 10);
    setCamera({ x, y, zoom });
    setSplit(42);
  }, [focus, grid, size.width, size.height, minimumScale]);

  useLayoutEffect(() => {
    const canvas = overlay.current;
    if (!canvas || !ready) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.ceil(size.width * ratio);
    canvas.height = Math.ceil(size.height * ratio);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.scale(ratio, ratio);
    ctx.lineJoin = "round";
    function trace(geometry: MultiPolygon) {
      ctx!.beginPath();
      for (const polygon of geometry) for (const ring of polygon) {
        ring.forEach((point, index) => {
          const [x, y] = toScreen(point);
          if (index === 0) ctx!.moveTo(x, y); else ctx!.lineTo(x, y);
        });
        ctx!.closePath();
      }
    }
    if (layers.boundary) {
      trace(dataset.boundary);
      ctx.setLineDash([8, 5]);
      ctx.strokeStyle = "#124cc8";
      ctx.lineWidth = 3.5; ctx.stroke();
      ctx.strokeStyle = "#eff7ff";
      ctx.lineWidth = 1.5; ctx.stroke();
      ctx.setLineDash([]);
    }
    // Optional extension: SYNTHETIC approval records (demo data, not real records).
    if (layers.approvals && run?.approvals) {
      ctx.setLineDash([5, 3]);
      for (const record of run.approvals.records) {
        const [left, top] = toScreen([record.bounds[0], record.bounds[3]]), [right, bottom] = toScreen([record.bounds[2], record.bounds[1]]);
        if (left > size.width || top > size.height || right < 0 || bottom < 0) continue;
        trace(record.polygons);
        ctx.fillStyle = "#c026d322"; ctx.fill("evenodd");
        ctx.strokeStyle = "#a21caf"; ctx.lineWidth = 1.5; ctx.stroke();
      }
      ctx.setLineDash([]);
    }
    if (layers.sites) {
      for (const site of run?.sites ?? []) {
        if (selected?.id === site.id) continue;
        const [x0, y0, x1, y1] = site.bounds;
        const [left, top] = toScreen([x0, y1]), [right, bottom] = toScreen([x1, y0]);
        if (left > size.width || top > size.height || right < 0 || bottom < 0) continue;
        if (right - left < 2 && bottom - top < 2 && site.rank > 20) continue;
        trace(site.polygons);
        ctx.strokeStyle = site.rank <= 20 ? "#ffc652" : "#fbc068b5";
        ctx.lineWidth = site.rank <= 20 ? 1.5 : 1;
        ctx.stroke();
      }
    }
    // The selected site is always outlined, even when the candidate-sites layer is switched off.
    if (selected) {
      trace(selected.polygons);
      ctx.fillStyle = "#33cbe027"; ctx.fill("evenodd");
      ctx.strokeStyle = "#102a43"; ctx.lineWidth = 4; ctx.stroke();
      ctx.strokeStyle = "#63e6ff"; ctx.lineWidth = 2.5; ctx.stroke();
    }
    if (focus?.reference) {
      const [x, y] = toScreen(focus.point);
      ctx.beginPath(); ctx.arc(x, y, 6, 0, Math.PI * 2);
      ctx.fillStyle = "#e3c4ff"; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = "#42306b"; ctx.stroke();
    }
  }, [size, ready, selected, focus, run, toScreen, layers, dataset.boundary]);

  function positionInFrame(event: { clientX: number; clientY: number }): Position {
    const element = viewport.current!;
    const rect = element.getBoundingClientRect();
    return [event.clientX - rect.left - element.clientLeft, event.clientY - rect.top - element.clientTop];
  }

  function moveSplit(event: PointerEvent<HTMLElement>) {
    setSplit(limit(positionInFrame(event)[0] / size.width * 100, 0, 100));
  }

  function changeZoom(factor: number, offset: Position = [0, 0]) {
    setCamera(current => {
      const zoom = limit(current.zoom * factor, 1, maxZoom);
      if (zoom === current.zoom) return current;
      const { x, y } = keepInFrame(current);
      const adjustment = (1 / current.zoom - 1 / zoom) / minimumScale;
      return keepInFrame({ zoom, x: x + offset[0] * adjustment, y: y + offset[1] * adjustment });
    });
  }

  function onWheel(event: WheelEvent<HTMLDivElement>) {
    if (!ready || !event.deltaY || (event.target as Element).closest("[data-controls]")) return;
    const [x, y] = positionInFrame(event);
    changeZoom(event.deltaY > 0 ? 1 / 1.19 : 1.19, [x - size.width / 2, y - size.height / 2]);
  }

  function pick(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    drag.current = null;
    if (!start || Math.hypot(event.clientX - start.x, event.clientY - start.y) >= 4 || !layers.sites) return;
    const point = toWorld(...positionInFrame(event));
    const [x, y] = point;
    const found = run?.sites.find(({bounds: [left, bottom, right, top], polygons}) =>
      left <= x && x <= right && bottom <= y && y <= top && contains(point, polygons));
    if (found) onSelect(found);
  }

  // Sharp Sentinel-2 pixels once each covers 2+ screen pixels; smooth when zoomed out (avoids aliasing).
  const position = { width: grid.width, height: grid.height, transform: "translate(" + px + "px," + py + "px) scale(" + scale + ")",
    imageRendering: scale >= 2 ? "pixelated" as const : "auto" as const };
  // The site tag sits on the top edge of the site's bounding box, so it never covers the site or a hotspot marker.
  const hotspots = selected && !focus?.reference ? selected.hotspots ?? [] : [];
  // The divider can reach both edges; its handle stays fully inside the map.
  const splitX = split / 100 * size.width;
  const handleNudge = Math.max(0, 17 - splitX) - Math.max(0, splitX - (size.width - 17));
  const tag = selected && !focus?.reference
    ? toScreen(hotspots.length ? [selected.projectedPoint[0], selected.bounds[3]] : [selected.bounds[2], selected.bounds[3]]) : null;
  const scaleWidth = [50, 100, 200, 500, 1000, 2000, 5000, 10000].filter(m => m * scale / grid.pixel <= 112).at(-1) ?? 20;
  const scaleText = scaleWidth >= 1000 ? number(scaleWidth / 1000) + " km" : scaleWidth + " m";
  const keySplit = (event: KeyboardEvent) => {
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault(); setSplit(old => limit(old + (event.key === "ArrowRight" ? 2 : -2), 0, 100));
    }
  };

  return <div ref={viewport} className="map-surface" role="region" aria-label="Satellite comparison map"
    onWheel={onWheel}
    onPointerDown={event => {
      if (!ready || !event.isPrimary || event.button !== 0 || (event.target as Element).closest("[data-controls]")) return;
      drag.current = { x: event.clientX, y: event.clientY, camera: visibleCamera, scale };
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={event => {
      const active = drag.current;
      if (!active || !event.isPrimary) return;
      setCamera(keepInFrame({ zoom: active.camera.zoom, x: active.camera.x - (event.clientX - active.x) / active.scale,
        y: active.camera.y - (event.clientY - active.y) / active.scale }));
    }}
    onPointerUp={pick} onPointerCancel={() => { drag.current = null; }}>
    {ready ? <>
      <div className="map-plane" style={position}>
        <img alt="" draggable={false} src={image(mode === "After" ? "after" : "before")} />
      </div>
      {mode === "Compare" && <div className="map-cut" style={{ clipPath: "inset(0 0 0 " + split + "%)" }}>
        <div className="map-plane" style={position}><img alt="" draggable={false} src={image("after")} /></div>
      </div>}
      <div className="map-plane" style={position}>
        {layers.roads && <img alt="" draggable={false} src={previewUrl(dataset, "roads")} />}
        {layers.buildings && <img alt="" draggable={false} src={previewUrl(dataset, "buildings")} />}
      </div>
      <canvas ref={overlay} aria-hidden="true" />
      {(mode !== "Compare" || split > 2) &&
        <span className="map-date left">{mode === "After" ? "After · " + date(dataset.afterDate) : "Before · " + date(dataset.beforeDate)}</span>}
      {mode === "Compare" && split < 98 && <span className="map-date right">After · {date(dataset.afterDate)}</span>}
      <div className="segments" data-controls>
        {(["Before","Compare","After"] as const).map(value => <button key={value} aria-pressed={mode === value}
          className={mode === value ? "on" : ""} onClick={() => setMode(value)}>{value}</button>)}
      </div>
      {mode === "Compare" && <div className="swipe-line" style={{ left: split + "%" }} data-controls>
        <button className="swipe-handle" role="slider" aria-label="Before and after divider" aria-valuemin={0} aria-valuemax={100}
          aria-valuenow={Math.round(split)} style={{ transform: "translate(calc(-50% + " + handleNudge + "px), -50%)" }}
          onKeyDown={keySplit} onPointerDown={event => {
            splitDrag.current = true; event.currentTarget.setPointerCapture(event.pointerId); moveSplit(event);
          }} onPointerMove={event => { if (splitDrag.current) moveSplit(event); }}
          onPointerUp={() => { splitDrag.current = false; }} onPointerCancel={() => { splitDrag.current = false; }}>
          <Icon name="swipe" />
        </button>
      </div>}
      {tag && tag[0] >= 0 && tag[0] <= size.width && tag[1] >= 0 && tag[1] <= size.height &&
        <span className={"map-pin" + (tag[0] > size.width - 100 ? " flip-x" : "") + (tag[1] < 72 ? " flip-y" : "")}
          style={{ left: tag[0], top: tag[1] }}>{selected?.id}</span>}
      {hotspots.map(h => {
        const [x, y] = toScreen(h.projected);
        return x > 0 && y > 0 && x < size.width && y < size.height &&
          <span key={h.rank} className="map-hotspot" style={{ left: x, top: y }}
            title={"Hotspot " + h.rank + ": " + (h.areaM2 / 10000).toFixed(2) + " ha" + (h.signals ? " - " + h.signals : "")}>{h.rank}</span>;
      })}
      <div className="segments palette" data-controls role="group" aria-label="Image colours">
        <button aria-pressed={palette === "true"} className={palette === "true" ? "on" : ""} onClick={() => setPalette("true")}
          title="Natural colour (B04, B03, B02)">True colour</button>
        <button aria-pressed={palette === "swir"} className={palette === "swir" ? "on" : ""} onClick={() => setPalette("swir")}
          title="False colour (B12, B08, B04): bare soil pink-red, roofs and concrete white-cyan, vegetation green">SWIR</button>
      </div>
      {layers.approvals && run?.approvals && <div className="synthetic-banner">SYNTHETIC approval records: demo data, not real records</div>}
      {palette === "swir" && <div className="map-legend">B12·B08·B04 &nbsp;
        <i className="key soil" />bare soil <i className="key hard" />roofs, concrete <i className="key veg" />vegetation</div>}
      <div className="zoom" data-controls>
        <button aria-label="Zoom in" title="Zoom in" disabled={camera.zoom === maxZoom} onClick={() => changeZoom(1.32)}><Icon name="plus" /></button>
        <button aria-label="Zoom out" title="Zoom out" disabled={camera.zoom === 1} onClick={() => changeZoom(1 / 1.32)}><Icon name="minus" /></button>
        <button aria-label="Reset map view" title="Reset map view" onClick={() => setCamera(initialCamera)}><Icon name="locate" /></button>
      </div>
      <div className="scale"><i style={{ width: scaleWidth * scale / grid.pixel }} />{scaleText}</div>
    </> : <div className="map-placeholder"><Icon name="map" /><span>Local imagery</span></div>}
  </div>;
}
