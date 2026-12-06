import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { PointerEvent } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { Bounds, Position } from "../shared/model.js";
import { areaAround, validBounds, type OnlineResult } from "../shared/online.js";
import { coordinates, date, Icon, number } from "./ui.js";
import { t, usePreferences } from "./i18n.js";
import { OsmLayer } from "./osmLayer.js";
import { platform, satelliteTiles } from "./platform.js";

const modes = ["Before", "Compare", "After"] as const;
type Mode = (typeof modes)[number];
const minSplit = 5;
const maxSplit = 95;
const clampSplit = (value: number) => Math.max(minSplit, Math.min(maxSplit, value));
const mapBounds = ([west, south, east, north]: Bounds): L.LatLngBoundsExpression => [[south, west], [north, east]];
const source = platform.openMapSource;

const decimal = "[+-]?\\d{1,3}(?:\\.\\d+)?";
const pair = new RegExp("^(" + decimal + ")\\s*[,\\s]\\s*(" + decimal + ")$");
const decimalComma = /^\s*([+-]?\d{1,3}(?:[.,]\d+)?)\s*;\s*([+-]?\d{1,3}(?:[.,]\d+)?)\s*$/;
const hemispheres = /^(\d{1,3}(?:[.,]\d+)?)\s*([NS])\s*[,;\s]+\s*(\d{1,3}(?:[.,]\d+)?)\s*([EW])$/i;

function parseCoordinatePair(value: string): Position | null {
  const text = value.trim().replaceAll("−", "-").replaceAll("°", "").toUpperCase();
  const toNumber = (part: string) => Number(part.replace(",", "."));
  const directional = hemispheres.exec(text);
  const plain = directional ? null : decimalComma.exec(text) ?? pair.exec(text);
  if (!directional && !plain) return null;
  const latitude = directional ? toNumber(directional[1]) * (directional[2] === "S" ? -1 : 1) : toNumber(plain![1]);
  const longitude = directional ? toNumber(directional[3]) * (directional[4] === "W" ? -1 : 1) : toNumber(plain![2]);
  return latitude >= -79 && latitude <= 83 && longitude >= -180 && longitude <= 180 ? [longitude, latitude] : null;
}

export function CoordinateSearch({ disabled, find }: { disabled: boolean; find: (point: Position) => void }) {
  const [value, setValue] = useState("");
  const [error, setError] = useState(false);
  return <form className="coordinate-search" role="search" aria-label={t("Search by coordinates")} onSubmit={event => {
    event.preventDefault();
    if (disabled) return;
    const position = parseCoordinatePair(value);
    setError(position === null);
    if (position) find(position);
  }}>
    <label htmlFor="atlas-coordinates">{t("Coordinates")}</label>
    <input id="atlas-coordinates" value={value} onChange={event => { setValue(event.target.value); setError(false); }}
      placeholder="41.2875, 69.4563" autoComplete="off" spellCheck={false} maxLength={90}
      aria-invalid={error} aria-describedby={error ? "atlas-coordinate-error" : undefined} />
    <button className="button" disabled={disabled || !value.trim()}><Icon name="search" />{t("Find")}</button>
    {error && <span className="coordinate-error" id="atlas-coordinate-error" role="alert">{t("Enter latitude (−79 to 83), then longitude (−180 to 180).")}</span>}
  </form>;
}

type AtlasProps = {
  bounds: Bounds;
  setBounds: (bounds: Bounds) => void;
  target: Position | null;
  result: OnlineResult | null;
  drawing: boolean;
  setDrawing: (drawing: boolean) => void;
  busy: boolean;
};

export function Atlas({ bounds, setBounds, target, result, drawing, setDrawing, busy }: AtlasProps) {
  const { lang } = usePreferences();
  const host = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const tiles = useRef<L.TileLayer | null>(null);
  const activeBox = useRef<L.LatLng | null>(null);
  const draft = useRef<L.Rectangle | null>(null);
  const imageLayers = useRef<[L.ImageOverlay, L.ImageOverlay] | null>(null);
  const [tileError, setTileError] = useState(false);
  const [invalidSelection, setInvalidSelection] = useState(false);
  const [mode, setMode] = useState<Mode>("Compare");
  const [split, setSplit] = useState(50);
  const [showLayers, setShowLayers] = useState(false);
  const [outline, setOutline] = useState(true);
  const [sites, setSites] = useState(true);
  const [roads, setRoads] = useState(false);
  const [buildings, setBuildings] = useState(false);
  const [vectorError, setVectorError] = useState(false);
  const vectorLayer = useRef<OsmLayer | null>(null);

  useLayoutEffect(() => {
    if (!host.current) return;
    const mapView = L.map(host.current, {
      zoomControl: false, attributionControl: false, minZoom: 3, maxZoom: 17, worldCopyJump: true,
      zoomSnap: 0.25, preferCanvas: true, zoomAnimation: false,
    });
    mapView.fitBounds(mapBounds(bounds), { padding: [90, 90], maxZoom: 14 });
    map.current = mapView;
    const tileLayer = L.tileLayer(satelliteTiles, {
      maxNativeZoom: 14, maxZoom: 17, keepBuffer: 1, bounds: [[-85, -180], [85, 180]], noWrap: true,
    }).addTo(mapView);
    tiles.current = tileLayer;
    tileLayer.on("tileerror", () => setTileError(true));
    const observer = new ResizeObserver(() => mapView.invalidateSize());
    observer.observe(host.current);
    return () => {
      observer.disconnect();
      mapView.remove();
      map.current = null;
      tiles.current = null;
      draft.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    const mapView = map.current;
    if (!mapView || !target) return;
    const [longitude, latitude] = target;
    const pin = L.marker([latitude, longitude], {
      icon: L.divIcon({ className: "atlas-search-pin", iconSize: [16, 16] }),
      title: coordinates(target), alt: coordinates(target),
    }).bindTooltip(coordinates(target), { direction: "top", offset: [0, -8] }).addTo(mapView);
    mapView.fitBounds(mapBounds(areaAround(target)), { padding: [65, 65], maxZoom: 15, animate: false });
    return () => { pin.remove(); };
  }, [target]);

  useLayoutEffect(() => {
    if (!map.current || (!outline && !drawing)) return;
    const box = L.rectangle(mapBounds(bounds), {
      color: "#75ebff", weight: 2, dashArray: "7 4", fill: false, interactive: false,
    }).addTo(map.current);
    return () => { box.remove(); };
  }, [bounds, outline, drawing]);

  useLayoutEffect(() => {
    setVectorError(false);
    if (!map.current || (!roads && !buildings)) return;
    const layer = new OsmLayer({ roads, buildings });
    layer.on("tileerror", () => setVectorError(true));
    vectorLayer.current = layer.addTo(map.current);
    return () => { layer.remove(); vectorLayer.current = null; };
  }, [roads, buildings]);

  useLayoutEffect(() => {
    if (!map.current || !result || !sites) return;
    const group = L.layerGroup().addTo(map.current);
    for (const site of result.sites) {
      const geometry = site.geometry.map(polygon => polygon.map(ring => ring.map(([longitude, latitude]) => L.latLng(latitude, longitude))));
      L.polygon(geometry, { color: "#ffbc51", weight: 2, fillColor: "#ffb43c", fillOpacity: 0.18 })
        .bindTooltip(site.id + " · " + number(site.areaM2) + " " + t("m²"), { sticky: true }).addTo(group);
    }
    return () => { group.remove(); };
  }, [result, sites, lang]);

  useLayoutEffect(() => {
    const mapView = map.current;
    if (!mapView || !result) return;
    const extent = mapBounds(result.request.bounds);
    const before = L.imageOverlay(result.images[0], extent, { pane: "tilePane", zIndex: 5, className: "atlas-before" }).addTo(mapView);
    const after = L.imageOverlay(result.images[1], extent, { pane: "tilePane", zIndex: 6, className: "atlas-after" }).addTo(mapView);
    imageLayers.current = [before, after];
    mapView.fitBounds(extent, { padding: [75, 95], maxZoom: 16, animate: false });
    setMode("Compare");
    setSplit(50);
    return () => {
      before.remove();
      after.remove();
      imageLayers.current = null;
    };
  }, [result]);

  const clipScenes = useCallback(() => {
    const viewport = host.current;
    const before = imageLayers.current?.[0].getElement();
    const after = imageLayers.current?.[1].getElement();
    if (!viewport || !before || !after) return;
    const frame = viewport.getBoundingClientRect();
    const image = before.getBoundingClientRect();
    // Leaflet moves the same two images with the map. The divider stays in viewport coordinates.
    const distance = Math.max(0, Math.min(image.width, frame.left + frame.width * split / 100 - image.left));
    before.style.visibility = mode === "After" ? "hidden" : "visible";
    after.style.visibility = mode === "Before" ? "hidden" : "visible";
    before.style.clipPath = mode === "Compare" ? "inset(0 " + (image.width - distance) + "px 0 0)" : "";
    after.style.clipPath = mode === "Compare" ? "inset(0 0 0 " + distance + "px)" : "";
  }, [mode, split]);

  useLayoutEffect(() => {
    const mapView = map.current;
    if (!mapView || !result) return;
    clipScenes();
    const events = "move zoom resize viewreset";
    mapView.on(events, clipScenes);
    return () => { mapView.off(events, clipScenes); };
  }, [result, clipScenes]);

  useLayoutEffect(() => {
    if (drawing) return;
    draft.current?.remove();
    draft.current = null;
    activeBox.current = null;
  }, [drawing]);

  function pointer(event: PointerEvent<HTMLElement>) {
    return map.current!.mouseEventToLatLng(event.nativeEvent);
  }

  function finish(event: PointerEvent<HTMLDivElement>) {
    if (!activeBox.current) return;
    const box = L.latLngBounds(activeBox.current, pointer(event));
    const extent = [box.getWest(), box.getSouth(), box.getEast(), box.getNorth()].map(value => Math.round(value * 1e6) / 1e6) as Bounds;
    activeBox.current = null;
    draft.current?.remove();
    draft.current = null;
    if (!validBounds(extent)) { setInvalidSelection(true); return; }
    setInvalidSelection(false);
    setBounds(extent);
    setDrawing(false);
  }

  function centreSelection() {
    const centre = map.current?.getCenter().wrap();
    if (!centre) return;
    const extent = areaAround([centre.lng, centre.lat]);
    if (!validBounds(extent)) { setInvalidSelection(true); return; }
    setInvalidSelection(false);
    setBounds(extent);
    setDrawing(false);
  }

  function moveSplit(event: PointerEvent<HTMLButtonElement>) {
    const frame = host.current?.getBoundingClientRect();
    if (frame?.width) setSplit(clampSplit((event.clientX - frame.left) / frame.width * 100));
  }

  return <section className={result ? "atlas has-comparison" : "atlas"} aria-label={t("Online imagery")}>
    <div className="leaflet-host" ref={host} />
    {drawing && <div className="draw-surface" onPointerDown={event => {
      if (event.button !== 0 || !map.current) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      activeBox.current = pointer(event);
      setInvalidSelection(false);
      draft.current?.remove();
      draft.current = L.rectangle(L.latLngBounds(activeBox.current, activeBox.current), {
        color: "#83f3ff", dashArray: "5 3", fillOpacity: 0.10,
      }).addTo(map.current);
    }} onPointerMove={event => {
      if (activeBox.current) draft.current?.setBounds(L.latLngBounds(activeBox.current, pointer(event)));
    }} onPointerUp={finish} onPointerCancel={() => setDrawing(false)} />}
    {result && <>
      <span className="map-date left">{t(mode === "After" ? "After" : "Before")} · {date(result.dates[mode === "After" ? 1 : 0])}</span>
      {mode === "Compare" && <span className="map-date right">{t("After")} · {date(result.dates[1])}</span>}
      <div className="segments" aria-label={t("Satellite comparison map")}>
        {modes.map(value => <button key={value} className={mode === value ? "on" : ""} aria-pressed={mode === value}
          onClick={() => setMode(value)}>{t(value)}</button>)}
      </div>
      {mode === "Compare" && <div className="swipe-line" style={{ left: split + "%" }}>
        <button className="swipe-handle" role="slider" aria-label={t("Before and after divider")} aria-valuemin={minSplit}
          aria-valuemax={maxSplit} aria-valuenow={Math.round(split)} onKeyDown={event => {
            const delta = event.key === "ArrowLeft" ? -2 : event.key === "ArrowRight" ? 2 : 0;
            if (!delta && event.key !== "Home" && event.key !== "End") return;
            event.preventDefault();
            setSplit(previous => event.key === "Home" ? minSplit : event.key === "End" ? maxSplit : clampSplit(previous + delta));
          }} onPointerDown={event => {
            if (event.button !== 0 || drawing) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            moveSplit(event);
          }} onPointerMove={event => {
            if (event.currentTarget.hasPointerCapture(event.pointerId)) moveSplit(event);
          }}><Icon name="swipe" /></button>
      </div>}
    </>}
    <div className="atlas-tools">
      <div className="atlas-toolbar">
        <button className={"button " + (drawing ? "primary" : "")} disabled={busy} aria-pressed={drawing}
          onClick={() => { setInvalidSelection(false); setDrawing(!drawing); }}>
          <Icon name="boundary" />{t(drawing ? "Cancel" : "Select area")}
        </button>
        <button className="button" disabled={busy} onClick={centreSelection}><Icon name="locate" />{t("Use map centre")}</button>
        <button className="button" aria-expanded={showLayers} aria-controls="atlas-layers" onClick={() => setShowLayers(!showLayers)}>
          <Icon name="layers" />{t("Layers")}
        </button>
      </div>
      {showLayers && <div id="atlas-layers" className="atlas-layers">
        <label><input type="checkbox" checked={outline} onChange={event => setOutline(event.target.checked)} />
          <Icon name="boundary" />{t("Selection boundary")}</label>
        <label><input type="checkbox" checked={sites} disabled={!result} onChange={event => setSites(event.target.checked)} />
          <Icon name="layers" />{t("Candidate sites")}</label>
        <label><input type="checkbox" checked={roads} onChange={event => setRoads(event.target.checked)} />
          <Icon name="roads" />{t("Roads")}</label>
        <label><input type="checkbox" checked={buildings} onChange={event => setBuildings(event.target.checked)} />
          <Icon name="buildings" />{t("Buildings")}</label>
        {vectorError && <div className="layers-error" role="status">{t("OpenStreetMap layers could not load.")}
          <button className="text-button" onClick={() => { setVectorError(false); vectorLayer.current?.redraw(); }}>{t("Retry")}</button>
        </div>}
      </div>}
      {(drawing || invalidSelection) && <div className="draw-notice" role="status">
        {t(invalidSelection ? "Choose valid dates and a rectangle 100 m–5 km per side." : "Drag a rectangle on the map")}
      </div>}
    </div>
    {tileError && <div className="tile-error" role="status">{t("Tile error")}
      <button onClick={() => { setTileError(false); tiles.current?.redraw(); }}>{t("Retry tiles")}</button>
    </div>}
    <div className="zoom atlas-zoom">
      <button title={t("Zoom in")} aria-label={t("Zoom in")} onClick={() => map.current?.zoomIn()}><Icon name="plus" /></button>
      <button title={t("Zoom out")} aria-label={t("Zoom out")} onClick={() => map.current?.zoomOut()}><Icon name="minus" /></button>
      <button title={t("Selected area")} aria-label={t("Selected area")} onClick={() => map.current?.fitBounds(mapBounds(bounds), { padding: [75, 90], maxZoom: 16 })}>
        <Icon name="locate" />
      </button>
    </div>
    <div className="tile-credit"><button onClick={() => source("eox")}>Sentinel-2 cloudless</button> · <button onClick={() => source("company")}>EOX IT Services GmbH</button>
      {" · Contains modified "}<button onClick={() => source("copernicus")}>Copernicus Sentinel data 2024</button>
      {(roads || buildings) && <> · <button onClick={() => source("osm")}>© OpenStreetMap contributors</button></>}
    </div>
  </section>;
}
