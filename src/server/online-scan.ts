import { parentPort, workerData } from "node:worker_threads";
import { PNG } from "pngjs";
import { readLandContext } from "./analysis.js";
import { scanOnline as runOnline, type RasterImage } from "../shared/online-detection.js";
import type { DatasetInfo, Grid } from "../shared/model.js";
import type { OnlineResult, ScanArea } from "../shared/online.js";

type PilotContext = Pick<DatasetInfo, "grid" | "context" | "beforeDate" | "afterDate">;
type ScanTask = { request: ScanArea; pilot?: PilotContext };

async function localContext(grid: Grid, pilot: PilotContext, firstDate: string, secondDate: string) {
  const offsetX = (grid.west - pilot.grid.west) / grid.pixel;
  const offsetY = (pilot.grid.north - grid.north) / grid.pixel;
  const x0 = Math.max(0, -offsetX), x1 = Math.min(grid.width, pilot.grid.width - offsetX);
  const y0 = Math.max(0, -offsetY), y1 = Math.min(grid.height, pilot.grid.height - offsetY);
  if (![offsetX, offsetY].every(Number.isInteger) || x0 >= x1 || y0 >= y1) return null;
  const original = await readLandContext(pilot);
  if (!original) return null;
  const cover = new Uint8Array(grid.width * grid.height);
  const septemberNdvi = new Uint8Array(cover.length);
  const withSeptember = firstDate === pilot.beforeDate && secondDate === pilot.afterDate;
  for (let row = y0; row < y1; row++) {
    const start = (row + offsetY) * pilot.grid.width + offsetX + x0;
    const end = start + x1 - x0, target = row * grid.width + x0;
    cover.set(original.cover.subarray(start, end), target);
    if (withSeptember) septemberNdvi.set(original.septemberNdvi.subarray(start, end), target);
  }
  return { cover, septemberNdvi };
}

function encode(image:RasterImage) {
  const png = new PNG({ width: image.width, height: image.height });
  png.data.set(image.pixels);
  return "data:image/png;base64," + PNG.sync.write(png).toString("base64");
}

export function scanOnlineFromNode(request: ScanArea, progress: (step:string)=>void, pilot?:PilotContext): Promise<OnlineResult> {
  return runOnline(request,progress,encode, (grid,epsg,a,b) =>
    epsg===32642 && pilot?.context && a>="2022-01-01" ? localContext(grid,pilot,a,b) : Promise.resolve(null));
}
export { scanOnlineFromNode as scanOnline };

if(parentPort) {
  const port=parentPort;
  const {request,pilot} = workerData as ScanTask;
  try { const result=await scanOnlineFromNode(request,step=>port.postMessage({status:"running",step}),pilot);port.postMessage({status:"ready",result}); }
  catch(e) { const tag=e instanceof Error?e.message:"network";port.postMessage({status:"error",code:["coverage","selection","clouds","no-scenes","catalog","source"].includes(tag)?tag:"network"}); }
}
