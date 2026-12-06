import { t, siteText, usePreferences, setPreferences, loadPreferences, languageNames } from "./i18n.js";
import React, { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import axios from "axios";
import { QueryClient, QueryClientProvider, useMutation, useQuery } from "@tanstack/react-query";
import { HashRouter, NavLink, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { categories, type StateOverview, type Candidate, type Category, type DatasetInfo, type Run, type Validation } from "../shared/model.js";
import { lonLat } from "../server/geometry.js";
import { LayerPanel, MapSurface, type Focus, type Layers } from "./Map.js";
import { coordinates, date, Icon, number, SiteDetails, Thumbnails } from "./ui.js";

import type { Language } from "../shared/online.js";
import { inBrowser, pilotApi as client, platform } from "./platform.js";
import "./style.css";
import "./workspace.css";

declare global {
  interface Window {
    landwatch: { selectDataFolder: (lang:Language) => Promise<void>; exportFiles: (lang:Language) => Promise<string | null>; openExportFolder: () => Promise<void>;
      openDataFolder: () => Promise<void>; openMapSource: (id:string) => Promise<void> };
  }
}

const OnlineMap = React.lazy(async () => ({ default: (await import("./OnlineMap.js")).OnlineMap }));

const cache = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 1 } } });
const refresh = () => cache.invalidateQueries({ queryKey: ["state"] });
const tabs = [["/", "Map","map"], ["/queue", "Review Queue","queue"], ["/validation", "Validation","validate"], ["/export", "Export","export"], ["/online","Online Map","globe"]] as const;
const steps = ["Reading local dataset", "Comparing images", "Grouping candidate sites", "Checking reference points", "Saving results"] as const;

function readable(error: unknown) {
  const message=axios.isAxiosError(error)?String(error.response?.data?.error ?? error.message):
    String(error instanceof Error ? error.message : error).replace(/^Error invoking remote method '[^']+': Error: /, "");
  const missing="Required file missing or unreadable";
  return message.startsWith(missing)?t(missing)+message.slice(missing.length):t(message);
}

function Empty({ title, description, children }: { title: string; description?: string; children?: React.ReactNode }) {
  return <div className="empty"><strong>{title}</strong>{description && <p>{description}</p>}{children}</div>;
}

function QueueView({ dataset, run, selected, select, locate }: {
  dataset: DatasetInfo; run: Run; selected: Candidate | null; select: (id: string) => void; locate: (site: Candidate) => void;
}) {
  const [search, setSearch] = useState("");
  const [order, setOrder] = useState("priority");
  const [page, setPage] = useState(0);
  const pageSize = 20;
  const matching = useMemo(() => {
    const result = run.sites.filter(site => site.id.toLowerCase().includes(search.trim().toLowerCase()));
    return order === "area" ? result.sort((a, b) => b.areaM2 - a.areaM2) : result;
  }, [run, search, order]);
  const rows = matching.slice(page * pageSize, (page + 1) * pageSize);
  const pages = Math.max(1, Math.ceil(matching.length / pageSize));
  return <div className="split-screen">
    <section className="list-pane">
      <div className="list-tools">
        <div className="pane-title">{t("Review queue")}</div>
        <label className="search"><Icon name="search" /><input aria-label={t("Search by site ID")} placeholder={t("Search by site ID")}
          value={search} onChange={e => { setSearch(e.target.value); setPage(0); }} /></label>
        <select aria-label={t("Sort sites")} value={order} onChange={e => { setOrder(e.target.value); setPage(0); }}>
          <option value="priority">{t("Priority")}</option><option value="area">{t("Largest area")}</option>
        </select>
      </div>
      <div className="table-scroll"><table>
        <thead><tr><th>{t("Priority")}</th><th>{t("Site ID")}</th><th>{t("Area")}</th><th>{t("Priority reason")}</th><th>{t("Status")}</th></tr></thead>
        <tbody>{rows.map(site => <tr key={site.id} onClick={() => select(site.id)} className={selected?.id === site.id ? "active-row" : ""}>
          <td>{site.rank}</td><td><button className="text-button" onClick={() => select(site.id)}>{site.id}</button></td>
          <td className="nowrap">{number(site.areaM2)} {t("m²")}</td><td>{siteText(site)}</td><td><span className="review">{t("Requires review")}</span></td>
        </tr>)}</tbody>
      </table>{!rows.length && <Empty title={t("No sites match the search")} />}</div>
      <div className="pagination">
        <span>{matching.length ? number(page * pageSize + 1) + "–" + number(Math.min((page + 1) * pageSize, matching.length)) : "0"} {t("of")} {number(matching.length)}</span>
        <div>
          <button aria-label={t("Previous page")} disabled={!page} onClick={() => setPage(p => p - 1)}>‹</button>
          <span>{page + 1} / {pages}</span>
          <button aria-label={t("Next page")} disabled={page + 1 >= pages} onClick={() => setPage(p => p + 1)}>›</button>
        </div>
      </div>
    </section>
    {selected && <SiteDetails dataset={dataset} site={selected} label={t("Locate on map")} action={() => locate(selected)} />}
  </div>;
}

function ValidationView({ dataset, run, locate }: { dataset: DatasetInfo; run: Run; locate: (point: Validation) => void }) {
  const [filter, setFilter] = useState<Category | null>(null);
  const [id, setId] = useState<string | null>(null);
  const rows = filter ? run.validation.filter(point => point.category === filter) : run.validation;
  const point = rows.find(point => point.id === id) ?? rows[0];
  return <div className="validation-screen">
    <div className="view-heading">
      <h1>{t("Validation")}</h1><span>{t("Priority sites compared with 26 image-based reference points.")}</span>
    </div>
    <div className="metrics">{categories.map(category => <button className={filter === category ? "metric picked" : "metric"} key={category}
      aria-pressed={filter === category} onClick={() => setFilter(filter === category ? null : category)}>
      <span>{t(category === "Correctly unchanged" ? category : category === "Uncertain case" ? "Uncertain cases" : category + "s")}</span>
      <strong>{run.validation.filter(point => point.category === category).length}</strong>
    </button>)}</div>
    <div className="split-screen diagnostic">
      <section className="list-pane">
        <div className="table-scroll"><table>
          <thead><tr><th>{t("Point ID")}</th><th>{t("Reference label")}</th><th>{t("Model output")}</th><th>{t("Category")}</th></tr></thead>
          <tbody>{rows.map(row => <tr key={row.id} className={point?.id === row.id ? "active-row" : ""} onClick={() => setId(row.id)}>
            <td><button className="text-button" onClick={() => setId(row.id)}>{row.id}</button></td>
            <td>{t(row.label.replaceAll("_", " "))}</td><td>{t(row.flagged ? "Flagged" : "Not flagged")}</td><td>{t(row.category)}</td>
          </tr>)}</tbody>
        </table>{!rows.length && <Empty title={t("No points in this category")} />}</div>
        <div className="pagination"><span>{rows.length} {t("points")}</span><span>{t("Matching distance 10 m")}</span></div>
      </section>
      {point && <aside className="inspector">
        <div className="pane-title">{t("Point details")}</div>
        <div className="inspector-body">
          <div className="site-title"><strong>{point.id}</strong></div>
          <dl className="details">
            <div><dt>{t("Category")}</dt><dd>{t(point.category)}</dd></div>
            <div><dt>{t("Reference")}</dt><dd>{t(point.label.replaceAll("_", " "))}</dd></div>
            <div><dt>{t("Model output")}</dt><dd>{t(point.flagged ? "Flagged" : "Not flagged")}</dd></div>
            <div><dt>{t("Site ID")}</dt><dd>{point.siteId ?? "—"}</dd></div>
            <div><dt>{t("Location")}</dt><dd>{coordinates(lonLat(point.position))}</dd></div>
          </dl>
          <Thumbnails dataset={dataset} bounds={[point.position[0] - 80, point.position[1] - 80, point.position[0] + 80, point.position[1] + 80]} />
          <button className="button outline" onClick={() => locate(point)}><Icon name="locate" />{t("Open on map")}</button>
        </div>
      </aside>}
    </div>
  </div>;
}

const files = [
  ["summary_metrics.csv", "Candidate counts, area and diagnostic totals"],
  ["validation_results.csv", "One row per reference point"],
  ["review_queue.geojson", "All candidate sites in WGS 84"],
  ["candidate_sites.gpkg", "Candidate polygons in EPSG:32642"],
];

function ExportView({ run }: { run: Run }) {
  const [exported, setExported] = useState<string | null>(null);
  const {lang}=usePreferences();
  const choose = useMutation({ mutationFn: () => platform.exportFiles(lang), onSuccess: folder => { if (folder) setExported(folder); } });
  const open = useMutation({ mutationFn: platform.openExportFolder });
  return <section className="export-screen">
    <div className="view-heading"><h1>{t("Export")}</h1>
      <button className="button primary" disabled={choose.isPending} onClick={() => choose.mutate()}>
        <Icon name="export" />{t(choose.isPending ? "Exporting…" : "Export all")}
      </button>
    </div>
    <div className="export-metrics">
      <div><strong>{number(run.sites.length)}</strong><span>{t("Candidate sites")}</span></div>
      <div><strong>{number(run.areaM2)} {t("m²")}</strong><span>{t("Total area")}</span></div>
      <div><strong>{number(run.areaM2 / 10000)} {t("ha")}</strong><span>{t("Total hectares")}</span></div>
    </div>
    <table className="file-table"><thead><tr><th>{t("File")}</th><th>{t("Contents")}</th></tr></thead><tbody>
      {files.map(([file, contents]) => <tr key={file}><td><Icon name="folder" />{file}</td><td>{t(contents)}</td></tr>)}
    </tbody></table>
    {exported && <div className="success"><div><strong>{t("Export complete")}</strong><span>{exported}</span></div>
      {!inBrowser && <button className="button" onClick={() => open.mutate()}>{t("Open folder")}</button>}
    </div>}
    {(choose.error || open.error) && <p role="alert" className="inline-error">{readable(choose.error ?? open.error)}</p>}
  </section>;
}

function UploadActions({ pick, disabled, pending }: {
  pick: (kind: "folder" | "archive" | "scenes") => void; disabled: boolean; pending: boolean;
}) {
  if (pending) return <button className="button" disabled><Icon name="folder" />{t(inBrowser ? "Reading local dataset" : "Opening folder…")}</button>;
  return <div className="upload-actions">
    {inBrowser && <button className="button primary" disabled={disabled} onClick={() => pick("archive")}><Icon name="data" />{t("Open ZIP")}</button>}
    <button className="button" disabled={disabled} onClick={() => pick("folder")}><Icon name="folder" />{t("Select data folder")}</button>
    {inBrowser && <button className="button" disabled={disabled} onClick={() => pick("scenes")}><Icon name="satellite" />{t("Open GeoTIFF files")}</button>}
  </div>;
}

function App() {
  const nav = useNavigate();
  const route = useLocation();
  const appearance=usePreferences();
  const isOnline=route.pathname==="/online";
  const [menu,setMenu]=useState<"region"|"dates"|null>(null);
  const [scene,setScene]=useState<{mode:"Before"|"After"|"Compare"}>();
  const [mapEpoch,setMapEpoch]=useState(0);
  const {data: state, error: loadError} = useQuery({
    queryKey: ["state"],
    queryFn: async () => (await client.get<StateOverview>("/state")).data,
    refetchInterval: query => {
      const data = query.state.data;
      return data?.job.status === "running" || data?.preview.status === "loading" && !data.datasetError ? 500 : false;
    },
  });
  const runQuery = useQuery({
    queryKey: ["run", state?.runId], enabled: Boolean(state?.runId),
    queryFn: async () => (await client.get<Run>("/runs/" + state?.runId)).data,
  });
  const [picked, setPicked] = useState<string | null>(null);
  const [focus, setFocus] = useState<Focus | null>(null);
  const [layers, setLayers] = useState<Layers>({boundary:true, sites:true, roads:true, buildings:true});
  const [hideFieldLike, setHideFieldLike] = useState(true);
  const [isDataOpen, setDataOpen] = useState(false);
  useEffect(()=>{
    function escape(e:KeyboardEvent){if(e.key==="Escape"){setMenu(null);setDataOpen(false);}}
    function outside(e:PointerEvent){if(!(e.target as Element).closest(".menu-anchor"))setMenu(null);}
    document.addEventListener("keydown",escape);document.addEventListener("pointerdown",outside);
    return ()=>{document.removeEventListener("keydown",escape);document.removeEventListener("pointerdown",outside);};
  },[]);
  useEffect(()=>{setMenu(null);},[route.pathname]);
  const openFolder=useMutation({mutationFn:platform.openDataFolder});
  const start = useMutation({ mutationFn: () => client.post("/analysis"), onSettled: refresh });
  const cancel = useMutation({ mutationFn: () => client.post("/analysis/cancel"), onSettled: refresh });
  const chooseData = useMutation({ mutationFn: (kind: "folder" | "archive" | "scenes") => kind === "folder"
    ? platform.selectDataFolder(appearance.lang) : kind === "archive" ? platform.selectArchive() : platform.selectScenes(),
    onSuccess: () => { setDataOpen(false); setFocus(null); }, onSettled: refresh });
  const dataset = state?.dataset;
  const chooseFiles = <UploadActions pick={kind => chooseData.mutate(kind)} disabled={chooseData.isPending || state?.job.status === "running"} pending={chooseData.isPending} />;
  const run = runQuery.data ?? null;
  const busy = start.isPending || state?.job.status === "running";
  const loadingResult = Boolean(state?.runId) && runQuery.isPending;
  const imagesReady = state?.preview.status === "ready";
  const selected = focus?.reference && !focus.reference.flagged ? null : run?.sites.find(site => site.id === picked) ?? run?.sites[0] ?? null;
  useEffect(() => { setPicked(null); setFocus(null); }, [run?.id, dataset?.key]);
  const step = state?.job.status === "running" ? state.job.step : steps[0];
  const banner = loadError || runQuery.error || start.error || cancel.error || chooseData.error || openFolder.error ||
    (state?.job.status === "error" ? state.job.message : null) ||
    (state?.preview.status === "error" ? state.preview.message : null);
  const launch = (site: Candidate) => {
    setPicked(site.id); setFocus({ point: site.projectedPoint, bounds: site.bounds }); nav("/");
  };
  const pointOnMap = (point: Validation) => {
    setPicked(point.siteId); setFocus({ point: point.position, reference: point }); nav("/");
  };
  const status = !state ? "Opening local dataset" : !dataset ? "Dataset unavailable" :
    !imagesReady ? state.preview.status === "error" ? "Imagery unavailable" : "Preparing imagery" :
    busy ? "Analysis running" : state.job.status === "error" ? "Analysis failed" :
    loadingResult ? "Loading results" : run ? "Analysis complete" : "Dataset ready";
  const statusReady = status === "Dataset ready" || status === "Analysis complete";

  return <div className="app-shell">
    <nav className="top-nav" aria-label={t("Workspace")}>
      <div className="brand"><img src="/brand/app-icon.png" alt="" />LandWatch</div>
      {tabs.map(([path,label,icon]) => <NavLink key={path} to={path} end><Icon name={icon}/>{t(label)}</NavLink>)}
      <div className="nav-tools"><select aria-label={t("Language")} value={appearance.lang} onChange={e=>setPreferences({lang:e.target.value as Language})}>
        {Object.entries(languageNames).map(([key,name])=><option key={key} value={key}>{name}</option>)}</select>
      <button className="icon-button" aria-label={t(appearance.theme==="dark"?"Light theme":"Dark theme")} title={t(appearance.theme==="dark"?"Light theme":"Dark theme")}
        onClick={()=>setPreferences({theme:appearance.theme==="dark"?"light":"dark"})}><Icon name={appearance.theme==="dark"?"sun":"moon"}/></button>
      <button className="nav-data" aria-haspopup="dialog" onClick={() => { chooseData.reset(); setDataOpen(true); }}><Icon name="data" />{t("Data")}</button></div>
    </nav>
    {!isOnline && <header className="toolbar">
      <div className="menu-anchor"><button className="button toolbar-field" aria-expanded={menu==="region"} onClick={()=>setMenu(menu==="region"?null:"region")}>
        <Icon name="pin" />{t(dataset?.name ?? "New Tashkent")}<span className="field-chevron"><Icon name="down" /></span></button>
        {menu==="region"&&<div className="drop-menu"><h3>{t("Study area")}</h3>
          {dataset&&<button onClick={()=>{setFocus(null);setLayers(o=>({...o,boundary:true}));setMapEpoch(n=>n+1);setMenu(null);nav("/");}}>
            <Icon name="boundary"/><span>{t(dataset.name)}<small>{number(dataset.areaKm2)} {t("km²")} · EPSG:32642</small></span></button>}
          <button onClick={()=>{setMenu(null);nav("/online");}}><Icon name="globe"/>{t("Other area on Online Map")}</button></div>}</div>
      {dataset && <div className="menu-anchor"><button className="button toolbar-field dates" aria-expanded={menu==="dates"} onClick={()=>setMenu(menu==="dates"?null:"dates")}>
        <Icon name="calendar" />{date(dataset.beforeDate)} – {date(dataset.afterDate)}<span className="field-chevron"><Icon name="down" /></span></button>
        {menu==="dates"&&<div className="drop-menu"><h3>{t("Acquisitions")}</h3>
          {(["Before","After"] as const).map((mode,i)=><button key={mode} onClick={()=>{setScene({mode});setMenu(null);nav("/");}}><Icon name="satellite"/>
            <span>{date(i?dataset.afterDate:dataset.beforeDate)}<small>{t(mode)} · Sentinel-2B</small></span></button>)}
          <button onClick={()=>{setMenu(null);nav("/online");}}><Icon name="calendar"/>{t("Choose dates online")}</button></div>}</div>}
      {!inBrowser && <button className="button icon-button" disabled={!dataset} title={t("Open dataset folder")} aria-label={t("Open dataset folder")} onClick={()=>openFolder.mutate()}><Icon name="folder"/></button>}
      <button className="button primary" onClick={() => start.mutate()} disabled={!imagesReady || busy || chooseData.isPending}>
        <Icon name="run" />{t(busy ? "Analysis running" : "Run analysis")}
      </button>
      <span className={"health " + (statusReady ? "healthy" : "")} role="status">
        {statusReady ? <Icon name="check" /> : <i aria-hidden="true" />}{t(status)}
      </span>
    </header>}
    {banner && <div className="banner" role="alert"><Icon name="warning" />{readable(banner)}</div>}
    <main className="workspace">
      <Routes>
        <Route path="/" element={dataset ? <div className="map-layout">
          <LayerPanel dataset={dataset} layers={layers} toggle={name => setLayers(old => ({...old,[name]:!old[name]}))}
            hideFieldLike={run ? hideFieldLike : undefined} onHideFieldLike={setHideFieldLike} />
          <MapSurface key={dataset.key + mapEpoch} scene={scene} dataset={dataset} ready={imagesReady} run={run} selected={selected} focus={focus} layers={layers}
            hideFieldLike={hideFieldLike}
            onSelect={site => { setPicked(site.id); setFocus(null); }}
            onShowBoundary={() => setLayers(old => old.boundary ? old : { ...old, boundary: true })} />
          {busy ? <aside className="inspector">
            <div className="pane-title">{t("Running analysis")}</div>
            <div className="inspector-body">
              <ol className="steps">{steps.map((value, i) => <li key={value} className={i <= steps.indexOf(step) ? "reached" : ""}>
                <i>{i < steps.indexOf(step) ? "✓" : i === steps.indexOf(step) ? "●" : "○"}</i>{t(value)}
              </li>)}</ol>
              <button className="button" disabled={cancel.isPending || step === "Saving results"} onClick={() => cancel.mutate()}>{t("Cancel analysis")}</button>
            </div>
          </aside> : selected ? <SiteDetails dataset={dataset} site={selected} label={t("Open in review queue")} icon="open" action={() => nav("/queue")} /> :
            <aside className="inspector"><div className="pane-title">{t("Site details")}</div>
              <div className="inspector-body">
                {focus?.reference ? <Empty title={focus.reference.id} description={t(focus.reference.category)} /> :
                  run ? <Empty title={t("0 candidate sites")} description={t("No change clusters met the 1,000 m² minimum.")} /> :
                  <><div className="mini-heading local-heading">{t(dataset.name === "New Tashkent" ? "New Tashkent pilot" : dataset.name)}</div>
                    <dl className="details"><div><dt>{t("Area")}</dt><dd>{number(dataset.areaKm2)} {t("km²")}</dd></div>
                      <div><dt>{t("Source")}</dt><dd>{t("Sentinel-2B L2A")}</dd></div><div><dt>{t("Pixel size")}</dt><dd>{t("10 m")}</dd></div></dl>
                    <p className="muted">{t(imagesReady ? "Run analysis to compare the two images and mark areas that changed. Open Review Queue to inspect the results." : "Preparing the local before and after views.")}</p></>}
              </div>
            </aside>}
        </div> : <Empty title={t(inBrowser ? "Open a satellite dataset" : state?.datasetError ? "Dataset unavailable" : "Opening local dataset")}
          description={inBrowser ? t("Choose the challenge ZIP, its extracted folder, or two aligned scenes and their quality masks.") : state?.datasetError ? readable(state.datasetError) : undefined}>
          {chooseFiles}
          {inBrowser && <p>{t("Your files are processed in this browser.")}</p>}
        </Empty>} />
        <Route path="/queue" element={dataset && run ? <QueueView key={run.id} dataset={dataset} run={run} selected={selected} select={setPicked} locate={launch} /> :
          <Empty title={t("Review queue")} description={t("Complete an analysis to see candidate sites.")} />} />
        <Route path="/validation" element={dataset && run?.validation.length ? <ValidationView key={run.id} dataset={dataset} run={run} locate={pointOnMap} /> :
          <Empty title={t("Validation")} description={t(dataset?.hasReferences === false ? "Reference points are available for the official challenge dataset." : "Complete an analysis to check all 26 reference points.")} />} />
        <Route path="/export" element={run ? <ExportView key={run.id} run={run} /> :
          <Empty title={t("Export")} description={t("Complete an analysis to export the review queue and diagnostics.")} />} />
        <Route path="/online" element={<React.Suspense fallback={<Empty title={t("Online Map")}/>}><OnlineMap/></React.Suspense>} />
        <Route path="*" element={<Empty title={t("Open the map to continue")} />} />
      </Routes>
    </main>
    <footer>
      {!isOnline && dataset && <><span>Sentinel-2B · 10 {t("m")}</span><span>EPSG:32642</span></>}
      {!isOnline && run && <span>{number(run.sites.length)} {t("candidate sites")}</span>}
      <span>{t(isOnline ? "Online imagery" : route.pathname === "/validation" ? "Image-based reference labels" : "Local workspace")}</span>
      {isOnline && <span>Copernicus Sentinel-2 · Element 84 Earth Search</span>}
      {dataset && route.pathname === "/" && (layers.roads || layers.buildings) &&
        <span className="map-attribution">{t("© OpenStreetMap contributors")}{layers.buildings && dataset.context?.buildings && " · Microsoft Global ML"}</span>}
    </footer>
    {isDataOpen && <div className="modal-backdrop" onClick={() => setDataOpen(false)}>
      <section className="modal" role="dialog" aria-modal="true" aria-label={t("Dataset")} onClick={e => e.stopPropagation()}>
        <header><h2>{t("Dataset")}</h2><button type="button" aria-label={t("Close")} onClick={() => setDataOpen(false)}><Icon name="close" /></button></header>
        {dataset && <><dl className="details"><div><dt>{t("Pilot")}</dt><dd>{t(dataset.name)}</dd></div>
          <div><dt>{t("First scene")}</dt><dd>{date(dataset.beforeDate)}</dd></div><div><dt>{t("Second scene")}</dt><dd>{date(dataset.afterDate)}</dd></div>
          <div><dt>{t("Grid")}</dt><dd>{t("10 m · EPSG:32642")}</dd></div></dl>
          <p className="path">{dataset.path}</p></>}
        <h3>{t("Data sources")}</h3>
        <p>Copernicus Sentinel (2023, 2025) · © OpenStreetMap contributors (ODbL)
          {dataset?.context && " · Element 84 Earth Search · © ESA WorldCover 2021 (CC BY 4.0)"}
          {dataset?.context?.buildings && " · Microsoft Global ML Building Footprints (CDLA Permissive 2.0)"}</p>
        <p>{t("Eight development points. Validation uses 26 image-based references.")}</p>
        <p>{t("Select the unpacked folder containing 01_aoi and 02_sentinel2.")}</p>
        {chooseData.error && <p className="inline-error" role="alert">{readable(chooseData.error)}</p>}
        {chooseFiles}
      </section>
    </div>}
  </div>;
}

void loadPreferences().catch(()=>{}).then(()=>createRoot(document.getElementById("root")!).render(
  <React.StrictMode><QueryClientProvider client={cache}><HashRouter><App /></HashRouter></QueryClientProvider></React.StrictMode>,
));
