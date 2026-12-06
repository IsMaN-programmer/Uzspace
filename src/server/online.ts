import { guide } from "../shared/guide.js";
import express from "express";
import { Worker } from "node:worker_threads";
import { z } from "zod";
import type { DatasetInfo } from "../shared/model.js";
import { osmTileRoutes } from "./osm-tiles.js";
import { validScanArea, type OnlineJob, type Language, type ChatMessage, type OnlineResult } from "../shared/online.js";
const date = z.iso.date();
const scanSchema = z.object({ bounds:z.tuple([z.number(),z.number(),z.number(),z.number()]), before:date, after:date }).refine(value => validScanArea(value));
const chatSchema = z.object({lang:z.enum(["en","ru","uz"]),messages:z.array(z.object({
  role:z.enum(["user","assistant"]),content:z.string().trim().min(1).max(2500)
})).min(1).max(10),selection:scanSchema.nullable()});
async function askModel(key:string,lang:Language,messages:ChatMessage[],result:OnlineResult|null) {
  const summary=result?{dates:result.dates,usablePercent:Math.round(result.usable*100),count:result.sites.length,
    areaM2:result.sites.reduce((a,s)=>a+s.areaM2,0),minimumAreaM2:1000,topSites:result.sites.slice(0,5).map(s=>({id:s.id,areaM2:s.areaM2}))}:null;
  const response=await fetch("https://api.openai.com/v1/responses",{method:"POST",headers:{"Authorization":"Bearer "+key,"Content-Type":"application/json"},
    signal:AbortSignal.timeout(45000),body:JSON.stringify({model:"gpt-4.1-mini",store:false,max_output_tokens:600,
      instructions:"You are the LandWatch remote-sensing assistant. Respond in "+({en:"English",ru:"Russian",uz:"Uzbek Latin"}[lang])+
      ". Explain observable physical changes and uncertainty. Do not infer permits, ownership or individuals. You cannot see imagery or perform actions. The local pilot uses Sentinel-2, SCL, 10 m, a 1000 m² minimum and a 10 m reference tolerance. Online scans examine two Sentinel-2 dates within 5 days of the chosen dates. The annual map is only for navigation. Measured scan summary: "+JSON.stringify(summary),
      input:messages})});
  if(!response.ok)throw new Error(response.status===401||response.status===403?"ai-key":response.status===429?"ai-quota":"ai-network");
  const data=await response.json() as {output?:{content?:{type:string;text?:string}[]}[]};
  const answer=data.output?.flatMap(entry=>entry.content??[]).filter(v=>v.type==="output_text").map(v=>v.text).join("\n").trim();
  if(!answer)throw new Error("ai-network");return answer;
}

export function onlineApi(getDataset: () => DatasetInfo | null, profile: string){
  const router=express.Router();
  router.use(express.json({ limit:"128kb" }));
  router.use("/osm", osmTileRoutes(profile));
  let key="";
  let job:OnlineJob={status:"idle"},worker:Worker|null=null,timer:ReturnType<typeof setTimeout>|undefined;
  const tiles=new Map<string,Buffer>();
  function stop(){clearTimeout(timer);const w=worker;worker=null;if(w)void w.terminate();}
  function close(){stop();key="";tiles.clear();}
  router.get("/tile/:z/:y/:x",async(req,res)=>{
    const coordinates=[req.params.z,req.params.y,req.params.x];
    if(!coordinates.every(n=>/^\d{1,6}$/.test(n))) {res.sendStatus(400);return;}
    const [z,y,x]=coordinates.map(Number);
    if(z>14||x>=2**z||y>=2**z){res.sendStatus(400);return;}
    const path=[z,y,x].join("/");
    try{
      let body=tiles.get(path);
      if(!body){
        const upstream=await fetch("https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/"+path+".jpg",{signal:AbortSignal.timeout(18000)});
        if(!upstream.ok || !upstream.headers.get("content-type")?.startsWith("image/")) throw new Error("tile");
        body=Buffer.from(await upstream.arrayBuffer());
        if(tiles.size>=160)tiles.delete(tiles.keys().next().value!);
        tiles.set(path,body);
      }
      res.set("Cache-Control","private, max-age=86400").type("image/jpeg").send(body);
    }catch{res.status(503).end();}
  });
  router.get("/scan",(_req,res)=>res.json(job));
  router.post("/scan",(req,res)=>{
    const parsed=scanSchema.safeParse(req.body);
    if(!parsed.success){res.status(400).json({error:"selection"});return;}
    if(worker){res.status(409).json({error:"busy"});return;}
    const dataset = getDataset();
    const pilot = dataset ? { grid:dataset.grid, beforeDate:dataset.beforeDate, afterDate:dataset.afterDate, context:dataset.context } : undefined;
    const active = new Worker(new URL("./online-scan.js", import.meta.url), { workerData: { request:parsed.data, pilot } });
    worker=active;job={status:"running",step:"catalog"};
    const fail=()=>{if(worker!==active)return;stop();job={status:"error",code:"network"};};
    timer=setTimeout(fail,240_000);
    active.on("message",(message:OnlineJob)=>{if(worker!==active)return;job=message;if(message.status!=="running"){clearTimeout(timer);worker=null;}});
    active.on("error",fail);active.on("exit",fail);
    res.status(202).json(job);
  });
  router.post("/cancel",(_req,res)=>{if(worker){stop();job={status:"idle"};}res.json(job);});
  router.get("/assistant",(_req,res)=>res.json({connected:Boolean(key)}));
  router.put("/assistant",(req,res)=>{
    const parsed=z.object({key:z.string().trim().max(600).refine(s=>!s||/^[!-~]{12,600}$/.test(s))}).safeParse(req.body);
    if(!parsed.success){res.status(400).json({error:"ai-key"});return;}
    key=parsed.data.key;res.json({connected:Boolean(key)});
  });
  router.post("/chat",async(req,res)=>{
    const parsed=chatSchema.safeParse(req.body);
    if(!parsed.success||parsed.data.messages.at(-1)?.role!=="user"){res.status(400).json({error:"message"});return;}
    const {messages,lang,selection}=parsed.data;
    const result=job.status==="ready" && selection && job.result.request.before===selection.before &&
      job.result.request.after===selection.after && job.result.request.bounds.every((v,i)=>v===selection.bounds[i])?job.result:null;
    try {
      if(key)res.json({mode:"ai",text:await askModel(key,lang,messages,result)});
      else res.json({mode:"guide",text:guide(lang,messages.at(-1)!.content,result)});
    } catch(error){const code=error instanceof Error?error.message:"";res.status(502).json({error:["ai-key","ai-quota"].includes(code)?code:"ai-network"});}
  });
  return {router,close};
}
