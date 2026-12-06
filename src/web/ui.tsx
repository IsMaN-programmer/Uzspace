import { t, siteText, locale } from "./i18n.js";
import { platform } from "./platform.js";
import type { PreviewName } from "../shared/model.js";
import type { CSSProperties } from "react";
import type { Bounds, Candidate, DatasetInfo, Position } from "../shared/model.js";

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
  globe: <><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4.2" ry="9"/><path d="M3 12h18"/></>,
  sun: <><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/></>,
  moon: <path d="M20.5 14.3A8.8 8.8 0 0 1 9.7 3.5a9 9 0 1 0 10.8 10.8Z"/>,
  chat: <path d="M4 4h16v12H9l-5 4V4Zm4 5h8m-8 3h5"/>,
  send: <path d="m3 4 18 8-18 8 3-8-3-8Zm3 8h15"/>,
  queue: <path d="M8 6h12M8 12h12M8 18h12M4 6h.1M4 12h.1M4 18h.1"/>,
  validate: <><path d="m12 2 8 3v6c0 5-4 8-8 11-4-3-8-6-8-11V5l8-3Z"/><path d="m8.5 11 2.5 2.5 4.5-5"/></>,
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

export const number = (value: number) => new Intl.NumberFormat(locale(), { maximumFractionDigits: 2 }).format(value);
const uzbekMonths = ["yanvar","fevral","mart","aprel","may","iyun","iyul","avgust","sentabr","oktabr","noyabr","dekabr"];
export function date(value: string) {
  const day = new Date(value);
  if (locale() === "uz-Latn-UZ") return day.getUTCDate() + " " + uzbekMonths[day.getUTCMonth()] + " " + day.getUTCFullYear();
  return new Intl.DateTimeFormat(locale(), { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(day);
}

export function previewUrl(dataset: DatasetInfo, name: string) {
  return platform.preview(dataset, (name + ".png") as PreviewName);
}

export function coordinates([lon, lat]: Position) {
  return Math.abs(lat).toFixed(4) + "° " + (lat >= 0 ? "N" : "S") + ", " + Math.abs(lon).toFixed(4) + "° " + (lon >= 0 ? "E" : "W");
}

export function Thumbnails({ dataset, bounds }: { dataset: DatasetInfo; bounds: Bounds }) {
  const [left, bottom, right, top] = bounds;
  const g = dataset.grid;
  const span = Math.max(right - left, (top - bottom) * 1.18, 80) * 1.52;
  const h = span / 1.18;
  const gridW = g.width * g.pixel, gridH = g.height * g.pixel;
  const x = (((left + right) / 2 - g.west - span / 2) / Math.max(1, gridW - span)) * 100;
  const y = ((g.north - (bottom + top) / 2 - h / 2) / Math.max(1, gridH - h)) * 100;
  return <div className="thumbs">{(["before", "after"] as const).map(side => <figure key={side}>
    <div className="thumb-image" role="img" aria-label={t(side + " satellite image")}
      style={{ backgroundImage: "url(" + previewUrl(dataset, side) + ")", backgroundSize: gridW / span * 100 + "% " + gridH / h * 100 + "%",
        backgroundPosition: Math.min(100, Math.max(0, x)) + "% " + Math.min(100, Math.max(0, y)) + "%" }} />
    <figcaption>{t(side === "before" ? "Before" : "After")}</figcaption>
  </figure>)}</div>;
}

export function SiteDetails({ dataset, site, action, label, icon = "locate" }: {
  dataset: DatasetInfo; site: Candidate; label: string; action: () => void; icon?: "locate" | "open";
}) {
  return <aside className="inspector">
    <div className="pane-title">{t("Site details")}</div>
    <div className="inspector-body">
      <div className="site-title"><strong>{site.id}</strong><span className="review">{t("Requires review")}</span></div>
      <dl className="details">
        <div><dt>{t("Area")}</dt><dd>{number(site.areaM2)} {t("m²")}</dd></div>
        <div><dt>{t("Priority")}</dt><dd>#{site.rank}</dd></div>
        <div><dt>{t("Location")}</dt><dd>{coordinates(site.location)}</dd></div>
      </dl>
      <Thumbnails dataset={dataset} bounds={site.bounds} />
      <h3>{t("Priority reason")}</h3>
      <p className="evidence">{siteText(site)}</p>
      <h3>{t("Evidence note")}</h3>
      <p className="evidence">{siteText(site,true)}</p>
      <button className="button outline" onClick={action}><Icon name={icon} />{label}</button>
    </div>
  </aside>;
}
