import { randomBytes } from "node:crypto";
import { readFile, access, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import express from "express";
import helmet from "helmet";
import { z } from "zod";
import type { AddressInfo } from "node:net";
import type { AppState, DatasetInfo } from "../shared/model.js";
import { buildingDetailSpan, contextImages, previewNames, previewRevision } from "../shared/model.js";
import type { Request, WorkerMessage } from "./worker.js";
import { inspectDataset } from "./dataset.js";
import { openHistory } from "./db.js";
import { exportRun } from "./export.js";
import { readBuildingFootprints } from "./buildings.js";
import { previewKey } from "./preview.js";
import { onlineApi } from "./online.js";

type Paths = { userData: string; data?: string; preview?: string; client: string };
const previewSchema = z.enum([...previewNames, ...contextImages]);
const coordinate = z.coerce.number().int().min(0).max(10_000_000);
const viewSchema = z.object({ west: coordinate, south: coordinate, east: coordinate, north: coordinate });
const describe = (error: unknown) => error instanceof Error ? error.message : String(error);

export async function createLocalApp(paths: Paths) {
  await mkdir(paths.userData, { recursive: true });
  const history = openHistory(paths.userData);
  const state: AppState = { dataset: null, datasetError: null, preview: { status: "loading" }, job: { status: "idle" }, run: null };
  const token = randomBytes(24).toString("hex");
  let address = "";
  let previewDirectory: string | null = null;
  let previewWorker: Worker | null = null;
  let analysisWorker: Worker | null = null;
  let choosingDataset = false;

  function spawn(request: Request, receive: (data: WorkerMessage) => void): Worker {
    const worker = new Worker(new URL("./worker.js", import.meta.url), { workerData: request });
    let done = false;
    worker.on("message", (message: WorkerMessage) => {
      if (message.type !== "stage") done = true;
      receive(message);
    });
    worker.on("error", error => { done = true; receive({ type: "error", message: describe(error) }); });
    worker.on("exit", code => {
      if (!done) receive({ type: "error", message: "The worker stopped before completing (code " + code + ")." });
    });
    return worker;
  }

  async function matchesPreview(directory: string, dataset: NonNullable<AppState["dataset"]>) {
    try {
      if ((await readFile(join(directory, "dataset-key.txt"), "utf8")).trim() !== previewKey(dataset)) return false;
      await Promise.all(previewNames.map(name => access(join(directory, name))));
      return true;
    } catch { return false; }
  }

  async function selectDataset(folder: string, remember = true) {
    if (state.job.status === "running" || choosingDataset) throw new Error("Wait for the current task to finish.");
    choosingDataset = true;
    try {
      const data = await inspectDataset(folder, paths.data);
      const cached = join(paths.userData, "preview", previewRevision, data.key);
      const prebuilt = paths.preview && await matchesPreview(paths.preview, data) ? paths.preview : undefined;
      const ready = prebuilt || await matchesPreview(cached, data);
      const previous = await history.latest(data.key);
      if (remember) await history.rememberDataset(data.path);
      const oldWorker = previewWorker;
      previewWorker = null;
      if (oldWorker) await oldWorker.terminate();
      state.dataset = data;
      state.run = previous;
      state.datasetError = null;
      state.job = { status: "idle" };
      state.preview = ready ? { status: "ready" } : { status: "loading" };
      previewDirectory = prebuilt ?? cached;
      if (!ready) {
        const worker = spawn({ type: "preview", dataset: data, target: cached }, message => {
          if (worker !== previewWorker) return;
          if (message.type === "ready") state.preview = { status: "ready" };
          if (message.type === "error") state.preview = { status: "error", message: message.message };
          if (message.type === "ready" || message.type === "error") previewWorker = null;
        });
        previewWorker = worker;
      }
    } finally { choosingDataset = false; }
  }

  const remembered = await history.datasetPath();
  let lastError: string | null = null;
  for (const candidate of [...new Set([remembered, paths.data])]) {
    if (!candidate) continue;
    try { await selectDataset(candidate, false); break; }
    catch (error) { lastError = describe(error); }
  }
  if (!state.dataset) state.datasetError = lastError ?? "Select the unpacked New Tashkent data pack.";

  const web = express();
  web.disable("x-powered-by");
  web.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"], connectSrc: ["'self'"], imgSrc: ["'self'", "data:", "blob:"],
        styleSrc: ["'self'", "'unsafe-inline'"], upgradeInsecureRequests: null,
      },
    },
  }));
  const api = express.Router();
  api.use((req, res, next) => {
    const origin = req.get("Origin");
    if (req.get("X-LandWatch-Session") !== token || (origin && origin !== address)) {
      res.status(403).json({ error: "Invalid application session." });
      return;
    }
    res.set("Cache-Control", "no-store");
    next();
  });
  api.get("/state", (_req, res) => {
    const { run, ...overview } = state;
    res.json({ ...overview, runId: run?.id ?? null });
  });
  api.get("/preferences", async (_req,res) => { res.json(await history.preferences()); });
  api.put("/preferences", express.json({limit:"2kb"}), async (req,res) => {
    const value=z.object({lang:z.enum(["en","ru","uz"]),theme:z.enum(["light","dark"])}).safeParse(req.body);
    if(!value.success){res.sendStatus(400);return;}
    await history.setPreferences(value.data);res.json(value.data);
  });
  api.get("/runs/:id", (req, res) => {
    if (!z.uuid().safeParse(req.params.id).success || state.run?.id !== req.params.id) {
      res.status(404).json({ error: "Analysis result not found." });
      return;
    }
    res.json(state.run);
  });
  api.get("/previews/:key/:image", (req, res) => {
    const image = previewSchema.safeParse(req.params.image);
    if (!image.success || req.params.key !== state.dataset?.key || state.preview.status !== "ready" || !previewDirectory) {
      res.status(404).end();
      return;
    }
    const root = image.data.startsWith("context-") ? state.dataset.context?.path : previewDirectory;
    if (!root) { res.status(404).end(); return; }
    res.sendFile(image.data, { root });
  });
  api.get("/buildings/:key", (req, res) => {
    const dataset = state.dataset;
    if (!dataset || dataset.key !== req.params.key) {
      res.status(404).json({ error: "Dataset unavailable." });
      return;
    }
    const parsed = viewSchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid map view bounds." });
      return;
    }
    const { west, south, east, north } = parsed.data;
    if (east <= west || north <= south || east - west > buildingDetailSpan || north - south > buildingDetailSpan) {
      res.status(400).json({ error: "Zoom in to load detailed building footprints." });
      return;
    }
    try { res.json(readBuildingFootprints(dataset, [west, south, east, north])); }
    catch { res.status(500).json({ error: "Could not read detailed building footprints." }); }
  });
  api.post("/analysis", (_req, res) => {
    if (!state.dataset || state.preview.status !== "ready" || state.job.status === "running" || choosingDataset) {
      res.status(409).json({ error: "Load a valid dataset or wait for the current analysis." });
      return;
    }
    state.job = { status: "running", step: "Reading local dataset" };
    const worker = spawn({ type: "analysis", dataset: state.dataset }, message => {
      if (analysisWorker !== worker) return;
      if (message.type === "stage") state.job = { status: "running", step: message.step };
      if (message.type === "error") {
        analysisWorker = null;
        state.job = { status: "error", message: message.message };
      }
      if (message.type === "result") {
        state.job = { status: "running", step: "Saving results" };
        void history.save(message.result).then(() => {
          state.run = message.result;
          state.job = { status: "idle" };
        }).catch(error => {
          state.job = { status: "error", message: describe(error) };
        }).finally(() => { analysisWorker = null; });
      }
    });
    analysisWorker = worker;
    res.status(202).json({ ok: true });
  });
  api.post("/analysis/cancel", (req, res) => {
    if (state.job.status === "running" && state.job.step === "Saving results") {
      res.status(409).json({ error: "Results are already being saved." });
      return;
    }
    const worker = analysisWorker;
    analysisWorker = null;
    state.job = { status: "idle" };
    if (worker) void worker.terminate();
    res.json({ ok: true });
  });
  const online = onlineApi(() => state.dataset, paths.userData);
  api.use("/online", online.router);
  web.use("/api", api);
  web.use(express.static(paths.client));
  const server = await new Promise<ReturnType<typeof web.listen>>((resolve, reject) => {
    const listener = web.listen(0, "127.0.0.1", () => resolve(listener));
    listener.once("error", reject);
  });
  address = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  return {
    address, token, selectDataset, getDatasetPath: () => state.dataset?.path,
    async exportInto(folder: string) {
      if (!state.dataset || !state.run) throw new Error("Run the analysis before exporting results.");
      const date = new Date().toISOString().replaceAll(":", "-").slice(0, 19);
      return exportRun(join(folder, "LandWatch-" + date + "-" + randomBytes(2).toString("hex")), state.dataset, state.run);
    },
    close() {
      online.close();
      const a = analysisWorker, p = previewWorker;
      analysisWorker = null; previewWorker = null;
      if (a) void a.terminate();
      if (p) void p.terminate();
      server.close();
      void history.close();
    },
  };
}
