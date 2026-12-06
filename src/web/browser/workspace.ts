import type { AppState, DatasetInfo, PreviewName, Run, StateOverview, Step } from "../../shared/model.js";
import { validScanArea, type OnlineJob, type OnlineResult, type ScanArea } from "../../shared/online.js";
import type { BrowserPack } from "./pack.js";
import type { BrowserTask } from "./worker.js";

type WorkerMessage<T> = { result: T } | { error: string } | { step: string };
type UploadKind = "folder" | "archive" | "scenes";
const state: AppState = {
  dataset: null, datasetError: null, preview: { status: "loading" }, job: { status: "idle" }, run: null,
};
const previews: Partial<Record<PreviewName, string>> = {};
let currentPack: BrowserPack | undefined;
let loading = false;
let offlineTask: ReturnType<typeof work<Run>> | undefined;
let onlineTask: ReturnType<typeof work<OnlineResult>> | undefined;
let onlineJob: OnlineJob = { status: "idle" };

function work<T>(task: BrowserTask, update?: (step: string) => void) {
  const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  let cancel = () => {};
  const promise = new Promise<T>((resolve, reject) => {
    cancel = () => { worker.terminate(); reject(new DOMException("Cancelled", "AbortError")); };
    worker.onerror = () => { worker.terminate(); reject(new Error("Could not run the browser analysis worker.")); };
    worker.onmessage = ({ data }: MessageEvent<WorkerMessage<T>>) => {
      if ("step" in data) { update?.(data.step); return; }
      worker.terminate();
      if ("error" in data) reject(new Error(data.error));
      else resolve(data.result);
    };
    worker.postMessage(task);
  });
  return { promise, cancel };
}

function choose(kind: UploadKind): Promise<File[]> {
  const input = document.createElement("input");
  input.type = "file";
  input.hidden = true;
  if (kind === "folder") input.setAttribute("webkitdirectory", "");
  if (kind === "archive") input.accept = ".zip,application/zip";
  if (kind === "scenes") { input.accept = ".tif,.tiff"; input.multiple = true; }
  document.body.append(input);
  return new Promise(resolve => {
    function done() {
      const files = Array.from(input.files ?? []);
      input.remove();
      resolve(files);
    }
    input.addEventListener("change", done, { once: true });
    input.addEventListener("cancel", done, { once: true });
    input.click();
  });
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export const browserWorkspace = {
  async open(kind: UploadKind) {
    if (loading || offlineTask) throw new Error("Wait for the current task to finish.");
    loading = true;
    try {
      const files = await choose(kind);
      if (!files.length) return;
      const { pack, previews: images } =
        await work<{ pack: BrowserPack; previews: Partial<Record<PreviewName, Blob>> }>({ kind: "open", files }).promise;
      for (const key of Object.keys(previews) as PreviewName[]) {
        URL.revokeObjectURL(previews[key]!);
        delete previews[key];
      }
      for (const [name, image] of Object.entries(images)) previews[name as PreviewName] = URL.createObjectURL(image);
      currentPack = pack;
      state.dataset = pack.dataset;
      state.preview = { status: "ready" };
      state.job = { status: "idle" };
      state.run = null;
    } finally { loading = false; }
  },
  overview(): StateOverview {
    return { dataset: state.dataset, datasetError: state.datasetError, preview: state.preview, job: state.job, runId: state.run?.id ?? null };
  },
  getRun(id: string) {
    if (state.run?.id !== id) throw new Error("Analysis result not found.");
    return state.run;
  },
  url(dataset: DatasetInfo, name: PreviewName): string {
    return dataset.key === currentPack?.dataset.key ? previews[name] ?? "" : "";
  },
  start() {
    if (!currentPack || loading || offlineTask) throw new Error("Load a valid dataset or wait for the current analysis.");
    state.job = { status: "running", step: "Reading local dataset" };
    const active = work<Run>({ kind: "analyze", pack: currentPack }, step => {
      if (offlineTask === active) state.job = { status: "running", step: step as Step };
    });
    offlineTask = active;
    void active.promise.then(run => {
      if (offlineTask !== active) return;
      state.run = run;
      state.job = { status: "idle" };
    }, error => {
      if (offlineTask === active) state.job = { status: "error", message: error.message };
    }).finally(() => { if (offlineTask === active) offlineTask = undefined; });
  },
  cancel() {
    const task = offlineTask;
    offlineTask = undefined;
    task?.cancel();
    state.job = { status: "idle" };
  },
  async export() {
    if (!state.run || !currentPack) throw new Error("Run the analysis before exporting results.");
    const { dataset } = currentPack;
    const blob = await work<Blob>({ kind: "export", pack: currentPack, run: state.run }).promise;
    const name = "LandWatch-" + dataset.beforeDate + "_" + dataset.afterDate + ".zip";
    download(blob, name);
    return name;
  },
  scan() { return onlineJob; },
  startScan(request: ScanArea) {
    if (!validScanArea(request)) throw new Error("selection");
    if (onlineTask) throw new Error("busy");
    onlineJob = { status: "running", step: "catalog" };
    const task = work<OnlineResult>({ kind: "online", request }, step => {
      if (onlineTask === task) onlineJob = { status: "running", step };
    });
    onlineTask = task;
    void task.promise.then(result => {
      if (onlineTask === task) onlineJob = { status: "ready", result };
    }, error => {
      if (onlineTask === task) onlineJob = { status: "error", code: error.message || "network" };
    }).finally(() => { if (onlineTask === task) onlineTask = undefined; });
    return onlineJob;
  },
  cancelScan() {
    const task = onlineTask;
    onlineTask = undefined;
    task?.cancel();
    onlineJob = { status: "idle" };
    return onlineJob;
  },
};
