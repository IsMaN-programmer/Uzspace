import axios, { AxiosError, type AxiosAdapter } from "axios";
import type { DatasetInfo, PreviewName } from "../shared/model.js";
import { guide } from "../shared/guide.js";
import type { ChatMessage, Language, ScanArea } from "../shared/online.js";
import { browserWorkspace } from "./browser/workspace.js";

export const inBrowser = !window.landwatch;
const credits: Record<string, string> = {
  eox: "https://s2maps.eu/", company: "https://eox.at/",
  copernicus: "https://dataspace.copernicus.eu/", catalog: "https://earth-search.aws.element84.com/v1",
  osm: "https://www.openstreetmap.org/copyright",
};

export const platform = {
  selectDataFolder: (lang: Language) => inBrowser ? browserWorkspace.open("folder") : window.landwatch.selectDataFolder(lang),
  selectArchive: () => browserWorkspace.open("archive"),
  selectScenes: () => browserWorkspace.open("scenes"),
  exportFiles: (lang: Language) => inBrowser ? browserWorkspace.export() : window.landwatch.exportFiles(lang),
  openDataFolder: () => window.landwatch.openDataFolder(),
  openExportFolder: () => window.landwatch.openExportFolder(),
  openMapSource: (id: string) => {
    if (!inBrowser) { void window.landwatch.openMapSource(id); return; }
    if (Object.hasOwn(credits, id)) window.open(credits[id], "_blank", "noopener,noreferrer");
  },
  preview: (dataset: DatasetInfo, file: PreviewName) => inBrowser
    ? browserWorkspace.url(dataset, file) : "/api/previews/" + dataset.key + "/" + file,
};

const adapter: AxiosAdapter = async config => {
  const route = (config.baseURL ?? "") + (config.url ?? "");
  const method = config.method?.toUpperCase() ?? "GET";
  const body = typeof config.data === "string" ? JSON.parse(config.data) : config.data;
  const response = (data: unknown, status = 200) => ({ data, status, statusText: status === 200 ? "OK" : "Error", config, headers: {} });
  try {
    if (route === "/api/state") return response(browserWorkspace.overview());
    if (route.startsWith("/api/runs/")) return response(browserWorkspace.getRun(route.split("/").at(-1)!));
    if (route === "/api/analysis") { browserWorkspace.start(); return response({ ok: true }); }
    if (route === "/api/analysis/cancel") { browserWorkspace.cancel(); return response({ ok: true }); }
    if (route === "/api/online/scan") return response(method === "POST" ? browserWorkspace.startScan(body as ScanArea) : browserWorkspace.scan());
    if (route === "/api/online/cancel") return response(browserWorkspace.cancelScan());
    if (route === "/api/online/assistant") return response({ connected: false });
    if (route === "/api/online/chat") {
      const { lang, messages, selection } = body as { lang: Language; messages: ChatMessage[]; selection: ScanArea | null };
      const latest = browserWorkspace.scan();
      const result = latest.status === "ready" && selection &&
        JSON.stringify(latest.result.request) === JSON.stringify(selection) ? latest.result : null;
      return response({ mode: "guide", text: guide(lang, messages.at(-1)?.content ?? "", result) });
    }
    throw new Error("Unrecognized browser workspace action.");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new AxiosError(message, "ERR_BAD_REQUEST", config, undefined, response({ error: message }, 400));
  }
};

export const pilotApi = axios.create({ baseURL: "/api", timeout: 10000, adapter: inBrowser ? adapter : undefined });
export const onlineClient = axios.create({ baseURL: "/api/online", timeout: 55000, adapter: inBrowser ? adapter : undefined });

export const satelliteTiles = inBrowser
  ? "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/{z}/{y}/{x}.jpg"
  : "/api/online/tile/{z}/{y}/{x}";
export function osmTile(z: number, x: number, y: number) {
  const path = [z, x, y].join("/");
  return inBrowser ? "https://vector.openstreetmap.org/shortbread_v1/" + path + ".mvt" : "/api/online/osm/" + path;
}
