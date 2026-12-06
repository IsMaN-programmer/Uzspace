import type { CSSProperties } from "react";
import { approvalText, builtContext, builtContextLabels, observationLabels, type FieldResult, type Bounds, type Candidate, type DatasetInfo, type MultiPolygon, type Position } from "../shared/model.js";

const sheetWidth = 1448;
const sheetHeight = 1086;
// The original artwork has unequal margins around the glyphs.
const spriteBounds = {
  map: [81, 104, 318, 312], export: [1151, 104, 1362, 303], data: [89, 427, 306, 672],
  layers: [434, 426, 663, 661], locate: [1129, 418, 1383, 670], search: [429, 772, 650, 992],
  folder: [773, 787, 1036, 981], warning: [1130, 774, 1385, 994],
} as const;

const outline = {
  pin: <><path d="M18 9c0 4.5-6 11-6 11S6 13.5 6 9a6 6 0 1 1 12 0Z" /><circle cx="12" cy="9" r="2" /></>,
  calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M7 3v4m10-4v4M3 10h18" /></>,
  down: <path d="m6 9 6 6 6-6" />,
  run: <path d="m7 3.5 13 8.5-13 8.5z" />,
  boundary: <rect x="3.5" y="3.5" width="17" height="17" rx="1" strokeDasharray="4 3" />,
  roads: <path d="M8 3 3 21m13-18 5 18M12 4v3m0 3.5v3m0 3.5v3" />,
  buildings: <path d="M3 21V11h5m0 10V4h8v17m0-13h5v13M3 21h18M11 8h2m-2 4h2m-2 4h2" />,
  satellite: <path d="M6.2 4.8a9.5 9.5 0 0 0 13 13L6.2 4.8ZM12 12l4-4m-.5-4A6 6 0 0 1 21 9m-9 7-4 4H4m4 0h4" />,
  grid: <path d="M3.5 3.5h6v6h-6zM14.5 3.5h6v6h-6zM3.5 14.5h6v6h-6zM14.5 14.5h6v6h-6z" />,
  open: <path d="M12 5H5v14h14v-7m-5-7h5v5m0-5-8 8" />,
  check: <><circle cx="12" cy="12" r="9" /><path d="m8 12 2.5 2.5 5-5" /></>,
  swipe: <path d="m8.5 7.5-4.5 4.5 4.5 4.5m7-9 4.5 4.5-4.5 4.5" />,
  plus: <path d="M5 12h14M12 5v14" />,
  minus: <path d="M5 12h14" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
} as const;

function isSpriteIcon(name: keyof typeof outline | keyof typeof spriteBounds): name is keyof typeof spriteBounds {
  return Object.hasOwn(spriteBounds, name);
}

export function Icon({ name }: { name: keyof typeof outline | keyof typeof spriteBounds }) {
  if (!isSpriteIcon(name)) return <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{outline[name]}</svg>;

  const [left, top, right, bottom] = spriteBounds[name];
  const side = Math.max(right - left, bottom - top) + 32;
  const x = (left + right - side) / 2;
  const y = (top + bottom - side) / 2;
  const style = {
    maskSize: `${sheetWidth / side * 100}% ${sheetHeight / side * 100}%`,
    maskPosition: `${x / (sheetWidth - side) * 100}% ${y / (sheetHeight - side) * 100}%`,
  } as CSSProperties;
  return <span className="icon sprite-icon" style={style} aria-hidden="true" />;
}

export const number = (value: number) => new Intl.NumberFormat("en", { maximumFractionDigits: 2 }).format(value);
export const date = (value: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
  .format(new Date(value));

export function previewUrl(dataset: DatasetInfo, name: string) {
  return "/api/previews/" + dataset.key + "/" + name + ".png";
}

export function coordinates([lon, lat]: Position) {
  return Math.abs(lat).toFixed(4) + "° " + (lat >= 0 ? "N" : "S") + ", " + Math.abs(lon).toFixed(4) + "° " + (lon >= 0 ? "E" : "W");
}

// Before/after crops around a site in true colour and SWIR false colour, with the site outline drawn on top.
// Coordinates are metres from the grid's north-west corner, so the full-resolution preview is placed 1:1.
export function Thumbnails({ dataset, polygons = [], bounds, marker }: {
  dataset: DatasetInfo; polygons?: MultiPolygon; bounds: Bounds; marker?: Position;
}) {
  const [left, bottom, right, top] = bounds;
  const g = dataset.grid;
  const span = Math.max(right - left, (top - bottom) * 1.18, 120) * 1.6;
  const h = span / 1.18;
  const gridW = g.width * g.pixel, gridH = g.height * g.pixel;
  const cx = (left + right) / 2 - g.west, cy = g.north - (bottom + top) / 2;
  const path = polygons.flatMap(polygon => polygon.map(ring =>
    ring.map(([x, y], i) => (i ? "L" : "M") + (x - g.west).toFixed(1) + " " + (g.north - y).toFixed(1)).join("") + "Z")).join("");
  const stroke = span / 160;
  const tiles = [["before", "Before · true colour"], ["after", "After · true colour"],
    ["before_swir", "Before · SWIR"], ["after_swir", "After · SWIR"]] as const;
  return <div className="thumbs">{tiles.map(([name, caption]) => <figure key={name}>
    <svg className="thumb-image" role="img" aria-label={caption} viewBox={[cx - span / 2, cy - h / 2, span, h].join(" ")}
      preserveAspectRatio="xMidYMid slice">
      <image href={previewUrl(dataset, name)} x={0} y={0} width={gridW} height={gridH} preserveAspectRatio="none"
        style={{ imageRendering: "pixelated" }} />
      <path d={path} fill="none" stroke="#102a43" strokeWidth={stroke * 2.4} fillRule="evenodd" />
      <path d={path} fill="none" stroke="#63e6ff" strokeWidth={stroke * 1.2} fillRule="evenodd" />
      {marker && <>
        <circle cx={marker[0] - g.west} cy={g.north - marker[1]} r={10} fill="none" stroke="#102a43" strokeWidth={stroke * 2.4} />
        <circle cx={marker[0] - g.west} cy={g.north - marker[1]} r={10} fill="none" stroke="#e3c4ff" strokeWidth={stroke * 1.2} />
      </>}
    </svg>
    <figcaption>{caption}</figcaption>
  </figure>)}</div>;
}

export function FieldVisit({ visit }: { visit: FieldResult }) {
  const verified = visit.gnssService?.toLowerCase().includes("galileo") && visit.osnmaAuthenticated === "yes";
  return <div className={"field-visit " + visit.observed}>
    <h3>Field visit {visit.demo && <span className="demo-tag">DEMO record</span>}</h3>
    <p><strong>{observationLabels[visit.observed]}</strong> · {visit.visitedUtc.slice(0, 16).replace("T", " ")} UTC · {visit.pointId}</p>
    <p className="muted">
      {visit.gnssService ?? "GNSS service not recorded"}{visit.accuracyM != null && " · ±" + visit.accuracyM + " m"}
      {" · OSNMA " + (visit.osnmaAuthenticated === "yes" ? "authenticated" : visit.osnmaAuthenticated === "no" ? "not authenticated" : "not recorded")}
      {verified && <span className="verified"> ✓ authenticated Galileo fix</span>}
    </p>
    <p className={visit.distanceM > 50 ? "warn" : "muted"}>
      {visit.distanceM === 0 ? "Recorded inside the site." : "Recorded " + visit.distanceM + " m from the site" + (visit.distanceM > 50 ? ": check the location." : ".")}
    </p>
    {visit.photoRefs && <p className="muted">Photos: {visit.photoRefs}</p>}
    {visit.notes && <p>{visit.notes}</p>}
    <p className="muted">A visit documents the ground; the status stays requires review.</p>
  </div>;
}

export function SiteDetails({ dataset, site, action, label, icon = "locate", visit }: {
  dataset: DatasetInfo; site: Candidate; label: string; action: () => void; icon?: "locate" | "open"; visit?: FieldResult;
}) {
  return <aside className="inspector">
    <div className="pane-title">Site details</div>
    <div className="inspector-body">
      <div className="site-title"><strong>{site.id}</strong><span className="review">Requires review</span></div>
      <dl className="details">
        <div><dt>Area</dt><dd>{number(site.areaM2)} m²</dd></div>
        <div><dt>Priority</dt><dd>#{site.rank}</dd></div>
        <div><dt>Location</dt><dd>{coordinates(site.location)}</dd></div>
        <div><dt>Change type</dt><dd>{site.changeType?.replaceAll("_", " ") ?? "—"}</dd></div>
        <div><dt>Confidence</dt><dd>{site.confidence ?? "—"}</dd></div>
        <div><dt>Periods</dt><dd>{dataset.beforeDate} → {dataset.afterDate}</dd></div>
        <div><dt>Sensors</dt><dd>{site.sensorsUsed ?? "S2"}</dd></div>
        {site.metrics?.s1VvChange != null && <div><dt>Radar ΔVV</dt><dd>{(site.metrics.s1VvChange >= 0 ? "+" : "") +
          site.metrics.s1VvChange.toFixed(1)} dB{site.metrics.radarConfirmed ? " · structure signal" : ""}</dd></div>}
        {site.metrics?.builtUsed && site.metrics.builtShare2018 != null && <div><dt>Built in 2018</dt><dd>
          {Math.round(site.metrics.builtShare2018 * 100)}% · {builtContextLabels[builtContext(site.metrics.builtShare2018)].split(":")[0]}
          <span className="muted"> (GHSL)</span></dd></div>}
      </dl>
      <Thumbnails dataset={dataset} polygons={site.polygons} bounds={site.bounds} />
      {visit && <FieldVisit visit={visit} />}
      {site.approval && <div className="approval-check">
        <h3>Approval check <span className="synthetic-tag">SYNTHETIC demo</span></h3>
        <p>{approvalText(site.approval)}</p>
        <p className="muted">Demo records, not real. A match or a missing record never changes the status: requires review.</p>
      </div>}
      {site.hotspots && site.hotspots.length > 0 && <>
        <h3>Inspect first</h3>
        <ol className="hotspots">{site.hotspots.map(h => <li key={h.rank}>
          <strong>{(h.areaM2 / 10000).toFixed(2)} ha</strong> · {h.location[1].toFixed(5)}, {h.location[0].toFixed(5)}
          {h.signals && <span className="muted"> · {h.signals}</span>}
        </li>)}</ol>
      </>}
      <h3>Priority reason</h3>
      <p className="evidence">{site.priorityReason}</p>
      <h3>Evidence note</h3>
      <p className="evidence">{site.evidence}</p>
      <button className="button outline" onClick={action}><Icon name={icon} />{label}</button>
    </div>
  </aside>;
}
