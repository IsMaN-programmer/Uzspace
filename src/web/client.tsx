import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import axios from "axios";
import { QueryClient, QueryClientProvider, useMutation, useQuery } from "@tanstack/react-query";
import { HashRouter, NavLink, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { approvalLabels, latestVisits, observationLabels, type FieldResult, builtContext, builtContextLabels, categories, type ApprovalMatch, type BuiltContext, type StateOverview, type Candidate, type Category, type DatasetInfo, type Run, type Validation } from "../shared/model.js";
import { lonLat } from "../server/geometry.js";
import { LayerPanel, MapSurface, type Focus, type Layers } from "./Map.js";
import { coordinates, date, Icon, number, SiteDetails, Thumbnails } from "./ui.js";
import "./style.css";

declare global {
  interface Window {
    landwatch: { selectDataFolder: () => Promise<void>; exportFiles: () => Promise<string | null>; openExportFolder: () => Promise<void> };
  }
}

const client = axios.create({ baseURL: "/api", timeout: 10_000 });
const cache = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 1 } } });
const refresh = () => cache.invalidateQueries({ queryKey: ["state"] });
const tabs = [["/", "Map"], ["/queue", "Review Queue"], ["/validation", "Validation"], ["/export", "Export"]] as const;
const steps = ["Reading local dataset", "Comparing images", "Grouping candidate sites", "Checking reference points", "Saving results"] as const;

function readable(error: unknown) {
  if (axios.isAxiosError(error)) return String(error.response?.data?.error ?? error.message);
  return String(error instanceof Error ? error.message : error)
    .replace(/^Error invoking remote method '[^']+': Error: /, "");
}

function Empty({ title, description, children }: { title: string; description?: string; children?: React.ReactNode }) {
  return <div className="empty"><strong>{title}</strong>{description && <p>{description}</p>}{children}</div>;
}

// Search, sort, page size and page survive switching tabs (the queue view remounts on each visit).
const queueMemory = { runId: "", search: "", order: "priority", pageSize: 20, page: 0, approval: "all", context: "all", field: "all" };

function FieldImport({ count }: { count: number }) {
  const input = React.useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState<string | null>(null);
  async function upload(file: File) {
    try {
      const body = JSON.parse(await file.text());
      const { data } = await client.post("/field-results", body, { timeout: 60_000 });
      setMessage("Imported " + data.imported + " visit" + (data.imported === 1 ? "" : "s") +
        (data.notVisited ? ", " + data.notVisited + " points not visited yet" : "") +
        (data.invalid ? ", " + data.invalid + " skipped" : "") + (data.unknownSites.length ? ", " + data.unknownSites.length + " unknown sites" : "") + ".");
    } catch (error) {
      const text = axios.isAxiosError(error) ? error.response?.data?.error ?? error.message : "The file is not valid GeoJSON.";
      setMessage(String(text));
    }
    refresh();
  }
  return <span className="field-import">
    <input ref={input} type="file" accept=".geojson,.json,application/geo+json,application/json" hidden
      onChange={e => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ""; }} />
    <button className="button outline small" onClick={() => input.current?.click()}
      title="Load a filled field_inspection.geojson (QField, QGIS, Mergin Maps) back into the queue">Import field results</button>
    {count > 0 && <button className="text-button" onClick={() => {
      if (window.confirm("Remove all imported field results?")) void client.delete("/field-results").then(() => { setMessage(null); refresh(); });
    }}>Clear</button>}
    {message && <span className="field-message" role="status">{message}</span>}
  </span>;
}

function QueueView({ dataset, run, selected, select, locate, fieldResults }: {
  dataset: DatasetInfo; run: Run; selected: Candidate | null; select: (id: string) => void; locate: (site: Candidate) => void;
  fieldResults: FieldResult[];
}) {
  const visits = useMemo(() => latestVisits(fieldResults), [fieldResults]);
  if (queueMemory.runId !== run.id) Object.assign(queueMemory, { runId: run.id, search: "", order: "priority", page: 0, approval: "all", context: "all", field: "all" });
  const [field, setField] = useState(queueMemory.field);
  const [approval, setApproval] = useState(queueMemory.approval);
  const [context, setContext] = useState(queueMemory.context);
  const [search, setSearch] = useState(queueMemory.search);
  const [order, setOrder] = useState(queueMemory.order);
  const [pageSize, setPageSize] = useState(queueMemory.pageSize);
  const matching = useMemo(() => {
    const result = run.sites.filter(site => site.id.toLowerCase().includes(search.trim().toLowerCase()) &&
      (approval === "all" || (site.approval?.match ?? "none") === approval) &&
      (context === "all" || (site.metrics?.builtShare2018 != null && builtContext(site.metrics.builtShare2018) === context)) &&
      (field === "all" || (field === "visited") === visits.has(site.id)));
    return order === "area" ? result.sort((a, b) => b.areaM2 - a.areaM2) : result;
  }, [run, search, order, approval, context, field, visits]);
  const pages = Math.max(1, Math.ceil(matching.length / pageSize));
  // Opening the queue for a selected site shows the page that contains it.
  const [page, setPageState] = useState(() => {
    const index = selected ? matching.findIndex(site => site.id === selected.id) : -1;
    return index >= 0 ? Math.floor(index / pageSize) : Math.min(queueMemory.page, pages - 1);
  });
  const setPage = (next: number) => setPageState(Math.max(0, Math.min(pages - 1, next)));
  const [pageText, setPageText] = useState(String(page + 1));
  useEffect(() => { setPageText(String(page + 1)); }, [page]);
  useEffect(() => { Object.assign(queueMemory, { search, order, pageSize, page, approval, context, field }); }, [search, order, pageSize, page, approval, context, field]);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => { if (scroller.current) scroller.current.scrollTop = 0; }, [page, pageSize]);
  useEffect(() => { scroller.current?.querySelector(".active-row")?.scrollIntoView({ block: "center" }); }, []);
  const rows = matching.slice(page * pageSize, (page + 1) * pageSize);
  const jump = () => { const n = Number.parseInt(pageText, 10); if (Number.isFinite(n)) setPage(n - 1); else setPageText(String(page + 1)); };
  return <div className="split-screen">
    <section className="list-pane">
      <div className="list-tools">
        <div className="pane-title">Review queue</div>
        <label className="search"><Icon name="search" /><input aria-label="Search by site ID" placeholder="Search by site ID"
          value={search} onChange={e => { setSearch(e.target.value); setPageState(0); }} /></label>
        <select aria-label="Sort sites" value={order} onChange={e => { setOrder(e.target.value); setPageState(0); }}>
          <option value="priority">Priority</option><option value="area">Largest area</option>
        </select>
        <select aria-label="Field visits" value={field} onChange={e => { setField(e.target.value); setPageState(0); }}>
          <option value="all">Field visits: all sites</option><option value="visited">Visited ({visits.size})</option><option value="not">Not visited yet</option>
        </select>
        <FieldImport count={fieldResults.length} />
        {run.builtFile && <select aria-label="Built-up context" title="Context from Copernicus GHSL 2018 built-up surface (not change evidence)"
          value={context} onChange={e => { setContext(e.target.value); setPageState(0); }}>
          <option value="all">Context: all sites</option>
          {(Object.keys(builtContextLabels) as BuiltContext[]).map(key => <option key={key} value={key}>{builtContextLabels[key]}</option>)}
        </select>}
        {run.approvals && <select aria-label="SYNTHETIC approval check" title="Optional demo with SYNTHETIC approval records (not real). Never changes requires_review."
          value={approval} onChange={e => { setApproval(e.target.value); setPageState(0); }}>
          <option value="all">SYNTHETIC approvals: all sites</option>
          {(Object.keys(approvalLabels) as ApprovalMatch[]).map(key => <option key={key} value={key}>{approvalLabels[key]}</option>)}
        </select>}
      </div>
      <div className="table-scroll" ref={scroller}><table>
        <thead><tr><th>Priority</th><th>Site ID</th><th>Area</th><th>Type</th><th>Confidence</th><th>Priority reason</th><th>Status</th></tr></thead>
        <tbody>{rows.map(site => <tr key={site.id} onClick={() => select(site.id)} className={selected?.id === site.id ? "active-row" : ""}>
          <td>{site.rank}</td><td><button className="text-button" onClick={() => select(site.id)}>{site.id}</button></td>
          <td className="nowrap">{number(site.areaM2)} m²</td><td className="nowrap">{site.changeType?.replaceAll("_", " ") ?? "—"}</td>
          <td>{site.confidence ?? "—"}</td><td>{site.priorityReason}</td><td><span className="review">Requires review</span>
            {visits.has(site.id) && <span className={"visit-chip " + visits.get(site.id)!.observed}>
              {observationLabels[visits.get(site.id)!.observed]}{visits.get(site.id)!.demo ? " · DEMO" : ""}</span>}</td>
        </tr>)}</tbody>
      </table>{!rows.length && <Empty title="No sites match the search" />}</div>
      <div className="pagination">
        <span>{matching.length ? number(page * pageSize + 1) + "–" + number(Math.min((page + 1) * pageSize, matching.length)) : "0"} of {number(matching.length)}</span>
        <div>
          <label className="page-size">Rows <select aria-label="Rows per page" value={pageSize} onChange={e => {
            const size = Number(e.target.value), first = page * pageSize;
            setPageSize(size); setPageState(Math.floor(first / size));
          }}>{[20, 50, 100, 250].map(n => <option key={n} value={n}>{n}</option>)}</select></label>
          <button aria-label="First page" title="First page" disabled={!page} onClick={() => setPage(0)}>«</button>
          <button aria-label="Previous page" title="Previous page" disabled={!page} onClick={() => setPage(page - 1)}>‹</button>
          <span className="page-jump"><input aria-label="Page number" inputMode="numeric" value={pageText}
            onChange={e => setPageText(e.target.value.replace(/[^0-9]/g, ""))} onBlur={jump}
            onKeyDown={e => { if (e.key === "Enter") jump(); }} /> / {number(pages)}</span>
          <button aria-label="Next page" title="Next page" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>›</button>
          <button aria-label="Last page" title="Last page" disabled={page + 1 >= pages} onClick={() => setPage(pages - 1)}>»</button>
        </div>
      </div>
    </section>
    {selected && <SiteDetails dataset={dataset} site={selected} label="Locate on map" action={() => locate(selected)} visit={visits.get(selected.id)} />}
  </div>;
}

function ValidationView({ dataset, run, locate }: { dataset: DatasetInfo; run: Run; locate: (point: Validation) => void }) {
  const [filter, setFilter] = useState<Category | null>(null);
  const [id, setId] = useState<string | null>(null);
  const rows = filter ? run.validation.filter(point => point.category === filter) : run.validation;
  const point = rows.find(point => point.id === id) ?? rows[0];
  return <div className="validation-screen">
    <div className="view-heading">
      <h1>Validation</h1><span>Agreement with image-based reference labels for the 26 sampled points.</span>
    </div>
    <div className="metrics">{categories.map(category => <button className={filter === category ? "metric picked" : "metric"} key={category}
      aria-pressed={filter === category} onClick={() => setFilter(filter === category ? null : category)}>
      <span>{category === "Correctly unchanged" ? category : category === "Uncertain case" ? "Uncertain cases" : category + "s"}</span>
      <strong>{run.validation.filter(point => point.category === category).length}</strong>
    </button>)}</div>
    <div className="split-screen diagnostic">
      <section className="list-pane">
        <div className="table-scroll"><table>
          <thead><tr><th>Point ID</th><th>Reference label</th><th>Model output</th><th>Category</th></tr></thead>
          <tbody>{rows.map(row => <tr key={row.id} className={point?.id === row.id ? "active-row" : ""} onClick={() => setId(row.id)}>
            <td><button className="text-button" onClick={() => setId(row.id)}>{row.id}</button></td>
            <td>{row.label.replaceAll("_", " ")}</td><td>{row.flagged ? "Flagged" : "Not flagged"}</td><td>{row.category}</td>
          </tr>)}</tbody>
        </table>{!rows.length && <Empty title="No points in this category" />}</div>
        <div className="pagination"><span>{rows.length} points</span><span>Matching distance 10 m</span></div>
      </section>
      {point && <aside className="inspector">
        <div className="pane-title">Point details</div>
        <div className="inspector-body">
          <div className="site-title"><strong>{point.id}</strong></div>
          <dl className="details">
            <div><dt>Category</dt><dd>{point.category}</dd></div>
            <div><dt>Reference</dt><dd>{point.label.replaceAll("_", " ")}</dd></div>
            <div><dt>Model output</dt><dd>{point.flagged ? "Flagged" : "Not flagged"}</dd></div>
            <div><dt>Site ID</dt><dd>{point.siteId ?? "—"}</dd></div>
            <div><dt>Location</dt><dd>{coordinates(lonLat(point.position))}</dd></div>
          </dl>
          <Thumbnails dataset={dataset} marker={point.position} bounds={[point.position[0] - 80, point.position[1] - 80, point.position[0] + 80, point.position[1] + 80]} />
          <button className="button outline" onClick={() => locate(point)}><Icon name="locate" />Open on map</button>
        </div>
      </aside>}
    </div>
  </div>;
}

const files = [
  ["summary_metrics.csv", "Candidate counts, area and diagnostic totals"],
  ["validation_results.csv", "One row per reference point"],
  ["review_queue.geojson", "All candidate sites in WGS 84"],
  ["review_queue.csv", "Same queue as a CSV table (template column order)"],
  ["review_hotspots.csv", "Where to start inside large sites (10 ha or more)"],
  ["approval_matching_SYNTHETIC.csv", "Optional demo: check against SYNTHETIC approval records (not real)"],
  ["candidate_sites.gpkg", "Candidate polygons in EPSG:32642"],
  ["field_pack/", "Field inspection pack for the top 50 sites: GPX waypoints, GeoJSON form, printable checklist"],
  ["field_results.csv", "Imported field visits (only when field results were imported)"],
];

function ExportView({ run }: { run: Run }) {
  const [exported, setExported] = useState<string | null>(null);
  const choose = useMutation({ mutationFn: () => window.landwatch.exportFiles(), onSuccess: folder => { if (folder) setExported(folder); } });
  const open = useMutation({ mutationFn: () => window.landwatch.openExportFolder() });
  return <section className="export-screen">
    <div className="view-heading"><h1>Export</h1>
      <button className="button primary" disabled={choose.isPending} onClick={() => choose.mutate()}>
        <Icon name="export" />{choose.isPending ? "Exporting…" : "Export all"}
      </button>
    </div>
    <div className="export-metrics">
      <div><strong>{number(run.sites.length)}</strong><span>Candidate sites</span></div>
      <div><strong>{number(run.areaM2)} m²</strong><span>Total area</span></div>
      <div><strong>{number(run.areaM2 / 10000)} ha</strong><span>Total hectares</span></div>
    </div>
    <table className="file-table"><thead><tr><th>File</th><th>Contents</th></tr></thead><tbody>
      {files.map(([file, contents]) => <tr key={file}><td><Icon name="folder" />{file}</td><td>{contents}</td></tr>)}
    </tbody></table>
    {exported && <div className="success"><div><strong>Export complete</strong><span>{exported}</span></div>
      <button className="button" onClick={() => open.mutate()}>Open folder</button>
    </div>}
    {(choose.error || open.error) && <p role="alert" className="inline-error">{readable(choose.error ?? open.error)}</p>}
  </section>;
}

function App() {
  const nav = useNavigate();
  const route = useLocation();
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
  const [layers, setLayers] = useState<Layers>({boundary:true, sites:true, roads:true, buildings:true, approvals:false});
  const [isDataOpen, setDataOpen] = useState(false);
  const start = useMutation({ mutationFn: () => client.post("/analysis"), onSettled: refresh });
  const cancel = useMutation({ mutationFn: () => client.post("/analysis/cancel"), onSettled: refresh });
  const chooseData = useMutation({ mutationFn: () => window.landwatch.selectDataFolder(),
    onSuccess: () => { setDataOpen(false); setFocus(null); }, onSettled: refresh });
  const dataset = state?.dataset;
  const run = runQuery.data ?? null;
  const busy = start.isPending || state?.job.status === "running";
  const loadingResult = Boolean(state?.runId) && runQuery.isPending;
  const imagesReady = state?.preview.status === "ready";
  const selected = focus?.reference && !focus.reference.flagged ? null : run?.sites.find(site => site.id === picked) ?? run?.sites[0] ?? null;
  useEffect(() => { setPicked(null); setFocus(null); }, [run?.id, dataset?.key]);
  const step = state?.job.status === "running" ? state.job.step : steps[0];
  const banner = loadError || runQuery.error || start.error || cancel.error || chooseData.error ||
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
    <nav className="top-nav" aria-label="Workspace">
      {tabs.map(([path,label]) => <NavLink key={path} to={path} end>{label}</NavLink>)}
      <button className="nav-data" aria-haspopup="dialog" onClick={() => { chooseData.reset(); setDataOpen(true); }}><Icon name="data" />Data</button>
    </nav>
    <header className="toolbar">
      <button className="button toolbar-field" aria-haspopup="dialog" onClick={() => setDataOpen(true)}>
        <Icon name="pin" />{dataset?.name ?? "New Tashkent"}<span className="field-chevron"><Icon name="down" /></span>
      </button>
      {dataset && <button className="button toolbar-field dates" aria-haspopup="dialog" onClick={() => setDataOpen(true)}>
        <Icon name="calendar" />{date(dataset.beforeDate)} – {date(dataset.afterDate)}<span className="field-chevron"><Icon name="down" /></span>
      </button>}
      <button className="button primary" onClick={() => start.mutate()} disabled={!imagesReady || busy || chooseData.isPending}>
        <Icon name="run" />{busy ? "Analysis running" : "Run analysis"}
      </button>
      <span className={"health " + (statusReady ? "healthy" : "")} role="status">
        {statusReady ? <Icon name="check" /> : <i aria-hidden="true" />}{status}
      </span>
    </header>
    {banner && <div className="banner" role="alert"><Icon name="warning" />{typeof banner === "string" ? banner : readable(banner)}</div>}
    <main className="workspace">
      <Routes>
        <Route path="/" element={dataset ? <div className="map-layout">
          <LayerPanel layers={layers} synthetic={Boolean(run?.approvals)} toggle={name => setLayers(old => ({...old,[name]:!old[name]}))} />
          <MapSurface key={dataset.key} dataset={dataset} ready={imagesReady} run={run} selected={selected} focus={focus} layers={layers}
            onSelect={site => { setPicked(site.id); setFocus(null); }} />
          {busy ? <aside className="inspector">
            <div className="pane-title">Running analysis</div>
            <div className="inspector-body">
              <ol className="steps">{steps.map((value, i) => <li key={value} className={i <= steps.indexOf(step) ? "reached" : ""}>
                <i>{i < steps.indexOf(step) ? "✓" : i === steps.indexOf(step) ? "●" : "○"}</i>{value}
              </li>)}</ol>
              <button className="button" disabled={cancel.isPending || step === "Saving results"} onClick={() => cancel.mutate()}>Cancel analysis</button>
            </div>
          </aside> : selected ? <SiteDetails dataset={dataset} site={selected} label="Open in review queue" icon="open" action={() => nav("/queue")}
            visit={latestVisits(state?.fieldResults ?? []).get(selected.id)} /> :
            <aside className="inspector"><div className="pane-title">Site details</div>
              <div className="inspector-body">
                {focus?.reference ? <Empty title={focus.reference.id} description={focus.reference.category} /> :
                  run ? <Empty title="0 candidate sites" description="No change clusters met the 1,000 m² minimum." /> :
                  <><div className="mini-heading local-heading">New Tashkent pilot</div>
                    <dl className="details"><div><dt>Area</dt><dd>{number(dataset.areaKm2)} km²</dd></div>
                      <div><dt>Source</dt><dd>Sentinel-2B L2A</dd></div><div><dt>Pixel size</dt><dd>10 m</dd></div></dl>
                    <p className="muted">{imagesReady ? "Run analysis to compare the two images and mark areas that changed. Open Review Queue to inspect the results." : "Preparing the local before and after views."}</p></>}
              </div>
            </aside>}
        </div> : <Empty title={state?.datasetError ? "Dataset unavailable" : "Opening local dataset"} description={state?.datasetError ?? undefined}>
          <button className="button" disabled={chooseData.isPending} onClick={() => chooseData.mutate()}><Icon name="folder" />Select data folder</button>
        </Empty>} />
        <Route path="/queue" element={dataset && run ? <QueueView key={run.id} dataset={dataset} run={run} selected={selected} select={setPicked} locate={launch} fieldResults={state?.fieldResults ?? []} /> :
          <Empty title="Review queue" description="Complete an analysis to see candidate sites." />} />
        <Route path="/validation" element={dataset && run ? <ValidationView key={run.id} dataset={dataset} run={run} locate={pointOnMap} /> :
          <Empty title="Validation" description="Complete an analysis to check all 26 reference points." />} />
        <Route path="/export" element={run ? <ExportView key={run.id} run={run} /> :
          <Empty title="Export" description="Complete an analysis to export the review queue and diagnostics." />} />
        <Route path="*" element={<Empty title="Open the map to continue" />} />
      </Routes>
    </main>
    <footer>
      {dataset && <><span>Sentinel-2B · 10 m</span><span>EPSG:32642</span></>}
      {run && <span>{number(run.sites.length)} candidate sites</span>}
      <span>{route.pathname === "/validation" ? "Image-based reference labels" : "Local workspace"}</span>
    </footer>
    {isDataOpen && <div className="modal-backdrop" onClick={() => setDataOpen(false)}>
      <section className="modal" role="dialog" aria-modal="true" aria-label="Dataset" onClick={e => e.stopPropagation()}>
        <header><h2>Dataset</h2><button type="button" aria-label="Close" onClick={() => setDataOpen(false)}><Icon name="close" /></button></header>
        {dataset && <><dl className="details"><div><dt>Pilot</dt><dd>New Tashkent</dd></div>
          <div><dt>First scene</dt><dd>{date(dataset.beforeDate)}</dd></div><div><dt>Second scene</dt><dd>{date(dataset.afterDate)}</dd></div>
          <div><dt>Grid</dt><dd>10 m · EPSG:32642</dd></div></dl>
          <p className="path">{dataset.path}</p></>}
        <p>Contains modified Copernicus Sentinel data (2023, 2025), processed via Microsoft Planetary Computer. Context layers © OpenStreetMap contributors, ODbL.</p>
        <p>Eight points were used for development. The 26 validation points describe agreement with image-based reference labels. Review candidates are physical changes for inspection.</p>
        <p>To load your copy of the pack, select the unpacked folder containing <code>01_aoi</code> and <code>02_sentinel2</code>.</p>
        {chooseData.error && <p className="inline-error" role="alert">{readable(chooseData.error)}</p>}
        <button className="button outline" disabled={busy || chooseData.isPending} onClick={() => chooseData.mutate()}>
          <Icon name="folder" />{chooseData.isPending ? "Opening folder…" : "Select data folder"}
        </button>
      </section>
    </div>}
  </div>;
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode><QueryClientProvider client={cache}><HashRouter><App /></HashRouter></QueryClientProvider></React.StrictMode>,
);
