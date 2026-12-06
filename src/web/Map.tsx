import { t } from "./i18n.js";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent, WheelEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { boundsOf, contains } from "../server/geometry.js";
import { buildingDetailSpan } from "../shared/model.js";
import type { Bounds, Candidate, DatasetInfo, MultiPolygon, Position, Run, Validation } from "../shared/model.js";
import { date, Icon, number, previewUrl } from "./ui.js";

export type Layer = "boundary" | "sites" | "roads" | "buildings";
export type Layers = Record<Layer, boolean>;
export type Focus = { point: Position; bounds?: Bounds; reference?: Validation };

export function LayerPanel({ dataset, layers, toggle, hideFieldLike, onHideFieldLike }: {
  dataset: DatasetInfo; layers: Layers; toggle: (name: Layer) => void;
  hideFieldLike?: boolean; onHideFieldLike: (value: boolean) => void;
}) {
  const rows = [
    { key: "boundary", name: "Pilot boundary", icon: "boundary" }, { key: "sites", name: "Candidate sites", icon: "layers" },
    { key: "roads", name: "Roads", icon: "roads" }, { key: "buildings", name: "Buildings", icon: "buildings" },
  ] as const;
  const buildingsCredit = dataset.context?.buildings ? "© OpenStreetMap contributors · Microsoft Global ML" : "© OpenStreetMap contributors";
  return <aside className="layers">
    <div className="pane-title">{t("Layers")}</div>
    <div className="layer-body">
      {rows.map(row => <label className="layer" key={row.key}
        title={row.key === "buildings" ? buildingsCredit : row.key === "boundary" ? t("Show the full analysis area") : undefined}>
        <input type="checkbox" checked={layers[row.key]} onChange={() => toggle(row.key)} />
        <Icon name={row.icon} /><span>{t(row.name)}</span><i className={"swatch " + row.key} aria-hidden="true" />
      </label>)}
      {layers.sites && hideFieldLike !== undefined && <label className="field-filter">
        <input type="checkbox" checked={hideFieldLike} onChange={event => onHideFieldLike(event.target.checked)} />
        {t("Hide likely field changes")}
      </label>}
      <div className="mini-heading">{t("Imagery")}</div>
      <div className="sensor"><Icon name="satellite" /> {t("Sentinel-2B")}</div>
      <div className="sensor"><Icon name="grid" /> {t("10 m")}</div>
    </div>
  </aside>;
}

type Camera = { x: number; y: number; zoom: number };
type CompareMode = "Before" | "Compare" | "After";
const limit = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
const maxZoom = 20;
const footprintGrid = 500;

export function MapSurface({ dataset, ready, run, selected, focus, layers, hideFieldLike, onSelect, onShowBoundary, scene }: {
  dataset: DatasetInfo; ready: boolean; run: Run | null; selected: Candidate | null;
  focus: Focus | null; layers: Layers; hideFieldLike: boolean; scene?: { mode: CompareMode };
  onSelect: (site: Candidate) => void; onShowBoundary: () => void;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; y: number; camera: Camera; scale: number } | null>(null);
  const splitDrag = useRef(false);
  const lastFocus = useRef<Focus | null>(null);
  const grid = dataset.grid;
  const view = dataset.context?.view ?? grid;
  const leftLimit = (view.west - grid.west) / grid.pixel;
  const topLimit = (grid.north - view.north) / grid.pixel;
  const frameWidth = view.width * view.pixel / grid.pixel;
  const frameHeight = view.height * view.pixel / grid.pixel;
  const [size, setSize] = useState({ width: 1, height: 1 });
  const [camera, setCamera] = useState<Camera | null>(null);
  const [fitBoundary, setFitBoundary] = useState(layers.boundary);
  const [mode, setMode] = useState<CompareMode>("Compare");
  useLayoutEffect(() => { if(scene)setMode(scene.mode); },[scene]);
  const [split, setSplit] = useState(50);
  const candidates = useMemo(() => hideFieldLike ? run?.sites ?? [] : [...(run?.sites ?? []), ...(run?.seasonal ?? [])],
    [run, hideFieldLike]);
  const selectedOnMap = hideFieldLike && selected?.fieldLike && !focus ? null : selected;
  const minimumScale = Math.max(size.width / frameWidth, size.height / frameHeight);
  const initialCamera = { x: grid.width / 2, y: grid.height / 2,
    zoom: Math.max(size.width / grid.width, size.height / grid.height) / minimumScale };
  const [pilotWest, pilotSouth, pilotEast, pilotNorth] = useMemo(() => boundsOf(dataset.boundary), [dataset.boundary]);
  const padding = Math.min(54, size.width / 8, size.height / 8);
  const pilotScale = Math.min((size.width - 2 * padding) * grid.pixel / (pilotEast - pilotWest),
    (size.height - 2 * padding) * grid.pixel / (pilotNorth - pilotSouth));

  function keepInFrame(next: Camera): Camera {
    const zoom = Math.max(1, next.zoom);
    const scale = minimumScale * zoom;
    const halfWidth = Math.min(frameWidth / 2, size.width / (2 * scale));
    const halfHeight = Math.min(frameHeight / 2, size.height / (2 * scale));
    return { zoom, x: limit(next.x, leftLimit + halfWidth, leftLimit + frameWidth - halfWidth),
      y: limit(next.y, topLimit + halfHeight, topLimit + frameHeight - halfHeight) };
  }

  const visibleCamera = fitBoundary ? {
    x: ((pilotWest + pilotEast) / 2 - grid.west) / grid.pixel,
    y: (grid.north - (pilotNorth + pilotSouth) / 2) / grid.pixel,
    zoom: pilotScale / minimumScale,
  } : keepInFrame(camera ?? initialCamera);
  const scale = minimumScale * visibleCamera.zoom;
  const px = size.width / 2 - visibleCamera.x * scale;
  const py = size.height / 2 - visibleCamera.y * scale;
  const toScreen = useCallback(([x, y]: Position): Position =>
    [px + (x - grid.west) / grid.pixel * scale, py + (grid.north - y) / grid.pixel * scale],
  [px, py, grid.west, grid.north, grid.pixel, scale]);
  const toWorld = (x: number, y: number): Position =>
    [grid.west + (x - px) / scale * grid.pixel, grid.north - (y - py) / scale * grid.pixel];

  const [screenWest, screenNorth] = toWorld(0, 0);
  const [screenEast, screenSouth] = toWorld(size.width, size.height);
  const west = Math.floor(screenWest / footprintGrid) * footprintGrid;
  const south = Math.floor(screenSouth / footprintGrid) * footprintGrid;
  const east = Math.ceil(screenEast / footprintGrid) * footprintGrid;
  const north = Math.ceil(screenNorth / footprintGrid) * footprintGrid;
  const detailedBuildings = ready && layers.buildings && east - west <= buildingDetailSpan && north - south <= buildingDetailSpan;
  const relatedBuildings = useQuery({
    queryKey: ["building-footprints", dataset.key, west, south, east, north],
    enabled: detailedBuildings,
    staleTime: Infinity,
    gcTime: 60_000,
    retry: false,
    queryFn: async ({ signal }): Promise<MultiPolygon> => {
      const query = new URLSearchParams({ west: String(west), south: String(south), east: String(east), north: String(north) });
      const response = await fetch(`/api/buildings/${dataset.key}?${query}`, { signal });
      if (!response.ok) throw new Error("Detailed building footprints are unavailable.");
      return response.json();
    },
  });
  const footprints = detailedBuildings ? relatedBuildings.data : undefined;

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
    if (layers.boundary) setFitBoundary(true);
  }, [layers.boundary]);

  useLayoutEffect(() => {
    if (!focus || lastFocus.current === focus || size.width <= 1 || size.height <= 1) return;
    lastFocus.current = focus;
    const x = (focus.point[0] - grid.west) / grid.pixel;
    const y = (grid.north - focus.point[1]) / grid.pixel;
    const extent = focus.bounds ? Math.max(focus.bounds[2] - focus.bounds[0], focus.bounds[3] - focus.bounds[1], 100) : 140;
    const zoom = limit(Math.min(size.width, size.height) * grid.pixel / (extent * minimumScale * 3.5), 1, 10);
    setCamera({ x, y, zoom });
    setFitBoundary(false);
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
    function trace(geometry: MultiPolygon, outside = false) {
      ctx!.beginPath();
      if (outside) ctx!.rect(0, 0, size.width, size.height);
      for (const polygon of geometry) for (const ring of polygon) {
        ring.forEach((point, index) => {
          const [x, y] = toScreen(point);
          if (index === 0) ctx!.moveTo(x, y); else ctx!.lineTo(x, y);
        });
        ctx!.closePath();
      }
    }
    if (footprints?.length) {
      trace(footprints);
      ctx.strokeStyle = "#32264d";
      ctx.lineWidth = 2.6; ctx.stroke();
      ctx.strokeStyle = "#e8d7ff";
      ctx.lineWidth = 1.25; ctx.stroke();
    }
    if (layers.boundary) {
      trace(dataset.boundary, true);
      ctx.fillStyle = "#12243e4d";
      ctx.fill("evenodd");
      trace(dataset.boundary);
      ctx.strokeStyle = "#124cc8";
      ctx.lineWidth = 5; ctx.stroke();
      ctx.setLineDash([8, 5]);
      ctx.strokeStyle = "#eff7ff";
      ctx.lineWidth = 2.25; ctx.stroke();
      ctx.setLineDash([]);
    }
    if (layers.sites) {
      for (const site of candidates) {
        if (selectedOnMap?.id === site.id) continue;
        const [x0, y0, x1, y1] = site.bounds;
        const [left, top] = toScreen([x0, y1]), [right, bottom] = toScreen([x1, y0]);
        if (left > size.width || top > size.height || right < 0 || bottom < 0) continue;
        if (right - left < 2 && bottom - top < 2 && site.rank > 20) continue;
        trace(site.polygons);
        ctx.setLineDash(site.fieldLike ? [4, 3] : []);
        ctx.strokeStyle = site.fieldLike ? "#e1b969ac" : site.rank <= 20 ? "#ffc652" : "#fbc068b5";
        ctx.lineWidth = site.rank <= 20 ? 1.5 : 1;
        ctx.stroke();
      }
      ctx.setLineDash([]);
      if (selectedOnMap) {
        trace(selectedOnMap.polygons);
        ctx.fillStyle = "#33cbe027"; ctx.fill("evenodd");
        ctx.strokeStyle = "#102a43"; ctx.lineWidth = 4; ctx.stroke();
        ctx.strokeStyle = "#63e6ff"; ctx.lineWidth = 2.5; ctx.stroke();
      }
    }
    if (focus?.reference) {
      const [x, y] = toScreen(focus.point);
      ctx.beginPath(); ctx.arc(x, y, 6, 0, Math.PI * 2);
      ctx.fillStyle = "#e3c4ff"; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = "#42306b"; ctx.stroke();
    }
  }, [size, ready, selectedOnMap, focus, candidates, toScreen, layers, dataset.boundary, footprints]);

  function positionInFrame(event: { clientX: number; clientY: number }): Position {
    const element = viewport.current!;
    const rect = element.getBoundingClientRect();
    return [event.clientX - rect.left - element.clientLeft, event.clientY - rect.top - element.clientTop];
  }

  function moveSplit(event: PointerEvent<HTMLElement>) {
    setSplit(limit(positionInFrame(event)[0] / size.width * 100, 5, 95));
  }

  function changeZoom(factor: number, offset: Position = [0, 0]) {
    if (factor <= 1 && visibleCamera.zoom <= 1) return;
    setCamera(current => {
      const from = fitBoundary ? visibleCamera : keepInFrame(current ?? initialCamera);
      const zoom = limit(from.zoom * factor, 1, maxZoom);
      if (zoom === from.zoom) return current;
      const { x, y } = from;
      const adjustment = (1 / from.zoom - 1 / zoom) / minimumScale;
      return keepInFrame({ zoom, x: x + offset[0] * adjustment, y: y + offset[1] * adjustment });
    });
    setFitBoundary(false);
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

  const position = { width: grid.width, height: grid.height, transform: "translate(" + px + "px," + py + "px) scale(" + scale + ")" };
  const contextPosition = {
    width: frameWidth, height: frameHeight,
    transform: "translate(" + (px + leftLimit * scale) + "px," + (py + topLimit * scale) + "px) scale(" + scale + ")",
  };
  const imagery = (period: "before" | "after") => <>
    {dataset.context && <div className="map-plane map-context" style={contextPosition}>
      <img alt="" draggable={false} src={previewUrl(dataset, period === "before" ? "context-before" : "context-after")} />
    </div>}
    <div className="map-plane map-imagery" style={position}>
      <img alt="" draggable={false} src={previewUrl(dataset, period)} />
    </div>
  </>;
  const tag = selectedOnMap && layers.sites && !focus?.reference ? toScreen(selectedOnMap.projectedPoint) : null;
  const scaleWidth = [50, 100, 200, 500, 1000, 2000, 5000, 10000].filter(m => m * scale / grid.pixel <= 112).at(-1) ?? 20;
  const scaleText = scaleWidth >= 1000 ? number(scaleWidth / 1000) + " "+t("km") : scaleWidth + " "+t("m");
  const keySplit = (event: KeyboardEvent) => {
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault(); setSplit(old => limit(old + (event.key === "ArrowRight" ? 2 : -2), 5, 95));
    }
  };

  return <div ref={viewport} className={fitBoundary ? "map-surface overview" : "map-surface"} role="region" aria-label={t("Satellite comparison map")}
    onWheel={onWheel}
    onPointerDown={event => {
      if (!ready || !event.isPrimary || event.button !== 0 || (event.target as Element).closest("[data-controls]")) return;
      drag.current = { x: event.clientX, y: event.clientY, camera: visibleCamera, scale };
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={event => {
      const active = drag.current;
      if (!active || !event.isPrimary) return;
      if (fitBoundary) {
        if (Math.hypot(event.clientX - active.x, event.clientY - active.y) < 4) return;
        setFitBoundary(false);
      }
      setCamera(keepInFrame({ zoom: active.camera.zoom, x: active.camera.x - (event.clientX - active.x) / active.scale,
        y: active.camera.y - (event.clientY - active.y) / active.scale }));
    }}
    onPointerUp={pick} onPointerCancel={() => { drag.current = null; }}>
    {ready ? <>
      {imagery(mode === "After" ? "after" : "before")}
      {mode === "Compare" && <div className="map-cut" style={{ clipPath: "inset(0 0 0 " + split + "%)" }}>
        {imagery("after")}
      </div>}
      <div className="map-plane" style={position}>
        {layers.roads && <img alt="" draggable={false} src={previewUrl(dataset, "roads")} />}
        {layers.buildings && !footprints && <img alt="" draggable={false} src={previewUrl(dataset, "buildings")} />}
      </div>
      <canvas ref={overlay} aria-hidden="true" />
      <span className="map-date left">{t(mode === "After" ? "After" : "Before")} · {date(mode === "After" ? dataset.afterDate : dataset.beforeDate)}</span>
      {mode === "Compare" && <span className="map-date right">{t("After")} · {date(dataset.afterDate)}</span>}
      <div className="segments" data-controls>
        {(["Before","Compare","After"] as const).map(value => <button key={value} aria-pressed={mode === value}
          className={mode === value ? "on" : ""} onClick={() => setMode(value)}>{t(value)}</button>)}
      </div>
      {mode === "Compare" && <div className="swipe-line" style={{ left: split + "%" }} data-controls>
        <button className="swipe-handle" role="slider" aria-label={t("Before and after divider")} aria-valuemin={5} aria-valuemax={95}
          aria-valuenow={Math.round(split)} onKeyDown={keySplit} onPointerDown={event => {
            splitDrag.current = true; event.currentTarget.setPointerCapture(event.pointerId); moveSplit(event);
          }} onPointerMove={event => { if (splitDrag.current) moveSplit(event); }}
          onPointerUp={() => { splitDrag.current = false; }} onPointerCancel={() => { splitDrag.current = false; }}>
          <Icon name="swipe" />
        </button>
      </div>}
      {tag && tag[0] > 0 && tag[0] < size.width - 15 && tag[1] > 40 && tag[1] < size.height - 20 &&
        <span className="map-pin" style={{ left: tag[0], top: tag[1] }}>{selectedOnMap?.id}</span>}
      <div className="zoom" data-controls>
        <button aria-label={t("Zoom in")} title={t("Zoom in")} disabled={visibleCamera.zoom === maxZoom} onClick={() => changeZoom(1.32)}><Icon name="plus" /></button>
        <button aria-label={t("Zoom out")} title={t("Zoom out")} disabled={visibleCamera.zoom <= 1} onClick={() => changeZoom(1 / 1.32)}><Icon name="minus" /></button>
        <button aria-label={t("Reset map view")} title={t("Reset map view")} onClick={() => {
          setFitBoundary(layers.boundary);
          setCamera(null);
        }}><Icon name="locate" /></button>
        <button aria-label={t("Show full pilot boundary")} title={t("Show full pilot boundary")} aria-pressed={fitBoundary && layers.boundary} onClick={() => {
          onShowBoundary();
          setFitBoundary(true);
        }}><Icon name="boundary" /></button>
      </div>
      <div className="scale"><i style={{ width: scaleWidth * scale / grid.pixel }} />{scaleText}</div>
    </> : <div className="map-placeholder"><Icon name="map" /><span>{t("Local imagery")}</span></div>}
  </div>;
}
