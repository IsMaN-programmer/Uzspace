import { randomBytes } from "node:crypto";
import { readFile, access, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import express from "express";
import helmet from "helmet";
import { z } from "zod";
import type { AddressInfo } from "node:net";
import type { AppState, DatasetInfo } from "../shared/model.js";
import { METHOD_VERSION, previewNames } from "../shared/model.js";
import type { Request, WorkerMessage } from "./worker.js";
import { inspectDataset } from "./dataset.js";
import { openHistory } from "./db.js";
import { exportRun } from "./export.js";
import { mergeFieldResults, parseFieldResults } from "./fieldresults.js";

type Paths = { userData: string; data?: string; preview?: string; client: string };
const previewSchema = z.enum(previewNames);
const describe = (error: unknown) => error instanceof Error ? error.message : String(error);

export async function createLocalApp(paths: Paths) {
  await mkdir(paths.userData, { recursive: true });
  const history = openHistory(paths.userData);
  const state: AppState = { dataset: null, datasetError: null, preview: { status: "loading" }, job: { status: "idle" }, run: null, fieldResults: [] };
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

  async function matchesPreview(directory: string, key: string) {
    try {
      if ((await readFile(join(directory, "dataset-key.txt"), "utf8")).trim() !== key) return false;
      await Promise.all(previewNames.map(name => access(join(directory, name))));
      return true;
    } catch { return false; }
  }

  async function selectDataset(folder: string, remember = true) {
    if (state.job.status === "running" || choosingDataset) throw new Error("Wait for the current task to finish.");
    choosingDataset = true;
    try {
      const data = await inspectDataset(folder);
      const cached = join(paths.userData, "preview", data.key);
      const prebuilt = paths.preview && await matchesPreview(paths.preview, data.key) ? paths.preview : undefined;
      const ready = prebuilt || await matchesPreview(cached, data.key);
      // A run saved by an older version of the method is not reopened; the user runs the analysis again.
      const stored = await history.latest(data.key);
      const previous = stored?.method === METHOD_VERSION ? stored : null;
      if (remember) await history.rememberDataset(data.path);
      const oldWorker = previewWorker;
      previewWorker = null;
      if (oldWorker) await oldWorker.terminate();
      state.dataset = data;
      state.run = previous;
      state.fieldResults = await history.fieldResults(data.key);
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
    res.sendFile(image.data, { root: previewDirectory });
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
  // Field results imported back from the inspection pack. They never change any site's status.
  api.post("/field-results", express.json({ limit: "20mb" }), async (req, res) => {
    if (!state.dataset || !state.run) {
      res.status(409).json({ error: "Run the analysis before importing field results." });
      return;
    }
    try {
      const { results, notVisited, invalid, unknownSites } = parseFieldResults(req.body, state.run);
      state.fieldResults = mergeFieldResults(state.fieldResults, results);
      await history.saveFieldResults(state.dataset.key, state.fieldResults);
      res.json({ imported: results.length, notVisited, invalid, unknownSites, total: state.fieldResults.length });
    } catch (error) {
      res.status(400).json({ error: describe(error) });
    }
  });
  api.delete("/field-results", async (_req, res) => {
    if (!state.dataset) { res.status(409).json({ error: "No dataset loaded." }); return; }
    state.fieldResults = [];
    await history.saveFieldResults(state.dataset.key, []);
    res.json({ ok: true });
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
  web.use("/api", api);
  web.use(express.static(paths.client));
  const server = await new Promise<ReturnType<typeof web.listen>>((resolve, reject) => {
    const listener = web.listen(0, "127.0.0.1", () => resolve(listener));
    listener.once("error", reject);
  });
  address = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  return {
    address, token, selectDataset,
    async exportInto(folder: string) {
      if (!state.dataset || !state.run) throw new Error("Run the analysis before exporting results.");
      const date = new Date().toISOString().replaceAll(":", "-").slice(0, 19);
      return exportRun(join(folder, "LandWatch-" + date + "-" + randomBytes(2).toString("hex")), state.dataset, state.run, state.fieldResults);
    },
    close() {
      const a = analysisWorker, p = previewWorker;
      analysisWorker = null; previewWorker = null;
      if (a) void a.terminate();
      if (p) void p.terminate();
      server.close();
      void history.close();
    },
  };
}
