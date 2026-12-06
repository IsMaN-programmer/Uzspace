import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import axios from "axios";
import type { Position } from "../shared/model.js";
import { areaAround, initialArea, sizeInMetres, validScanArea, type ChatMessage, type OnlineJob, type OnlineResult, type ScanArea } from "../shared/online.js";
import { Atlas, CoordinateSearch } from "./Atlas.js";
import { date, Icon, number } from "./ui.js";
import { t, usePreferences, onlineError } from "./i18n.js";
import { inBrowser, onlineClient as api } from "./platform.js";


const steps:Record<string,string>={catalog:"Searching the satellite catalog",quality:"Checking cloud masks",bands:"Reading spectral bands",detect:"Tracing changes"};
let lastSelection:ScanArea={bounds:initialArea,before:"2023-08-17",after:"2025-08-16"};
type Entry=ChatMessage & {mode?:"ai"|"guide"};
let conversation:Entry[]=[];

function parseError(e:unknown){return onlineError(axios.isAxiosError(e)?String(e.response?.data?.error??"network"):"network");}
function same(a:ScanArea,b:ScanArea){return a.before===b.before&&a.after===b.after&&a.bounds.every((value,i)=>value===b.bounds[i]);}

function exportOnline(result:OnlineResult){
  const collection={type:"FeatureCollection",features:result.sites.map(s=>({type:"Feature",geometry:{type:"MultiPolygon",coordinates:s.geometry},
    properties:{site_id:s.id,area_m2:s.areaM2,lon:s.location[0],lat:s.location[1],status:"requires_review",period_1:result.dates[0],period_2:result.dates[1],scene_1:result.scenes[0],scene_2:result.scenes[1]}}))};
  const url=URL.createObjectURL(new Blob([JSON.stringify(collection)],{type:"application/geo+json"}));
  const a=document.createElement("a");a.href=url;a.download="LandWatch-"+result.dates.join("_")+".geojson";a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function Chat({selection}:{selection:ScanArea}){
  const {lang}=usePreferences();
  const cache=useQueryClient();
  const [messages,setMessages]=useState<Entry[]>(conversation),[text,setText]=useState(""),[settings,setSettings]=useState(false),[key,setKey]=useState("");
  const bottom=useRef<HTMLDivElement>(null);
  const config=useQuery({queryKey:["assistant"],queryFn:async()=>(await api.get<{connected:boolean}>("/assistant")).data});
  const connect=useMutation({mutationFn:async(value:string)=>(await api.put<{connected:boolean}>("/assistant",{key:value})).data,
    onSuccess:data=>{cache.setQueryData(["assistant"],data);setKey("");setSettings(false);}});
  const send=useMutation({mutationFn:async(q:string)=>{
    const input: ChatMessage[] = [...messages.slice(-8).map(({role,content}) => ({role,content:content.slice(0,2500)})), {role:"user",content:q}];
    const response = await api.post<{mode:"ai"|"guide";text:string}>("/chat",{messages:input,lang,selection:validScanArea(selection)?selection:null});
    return {q,...response.data};
  },onSuccess:({q,mode,text:reply})=>{conversation=[...messages,{role:"user" as const,content:q},{role:"assistant" as const,content:reply,mode}].slice(-40);
    setMessages(conversation);setText("");}});
  useEffect(()=>{bottom.current?.scrollIntoView({block:"nearest"});},[messages,send.isPending]);
  const connected=config.data?.connected;
  return <section className="chat-panel">
    <div className="panel-heading"><span className="feature-icon"><Icon name="chat"/></span><div><h2>{t("Map assistant")}</h2>
      <small>{connected?"OpenAI · GPT-4.1 mini":t("Local guide")}</small></div></div>
    {!inBrowser && <button className="button outline key-toggle" onClick={()=>{setSettings(!settings);setKey("");connect.reset();}}>{t(connected?"AI connected":"Connect AI")}</button>}
    {settings&&<form className="key-form" onSubmit={e=>{e.preventDefault();connect.mutate(key.trim());}}>
      <label>{t("OpenAI API key")}<input type="password" autoComplete="off" value={key} onChange={e=>setKey(e.target.value)}/></label>
      <p className="muted">{t("Session key help")}</p>
      <button className="button primary" disabled={connect.isPending||key.trim().length<12}>{t("Connect")}</button>
      {connected&&<button type="button" className="button" onClick={()=>connect.mutate("")}>{t("Disconnect")}</button>}
      {connect.error&&<p className="inline-error" role="alert">{parseError(connect.error)}</p>}</form>}
    <div className="chat-history" aria-live="polite">
      {!messages.length&&!connected&&<p className="muted">{t(inBrowser ? "A local guide can explain and summarize your scan." : "A local guide answers common questions. Connect AI for a conversation about your scan.")}</p>}
      {messages.map((msg,i)=><article key={i} className={"message "+msg.role}><strong>{msg.role==="user"?t("You"):msg.mode==="ai"?"OpenAI":t("Local guide")}</strong><p>{msg.content}</p></article>)}
      {send.isPending&&<p className="muted" role="status">…</p>}
      <div ref={bottom}/></div>
    <div className="quick-asks">{["How do I scan an area?","Explain detection","Summarize results"].map(prompt=><button key={prompt} disabled={send.isPending}
      onClick={()=>{setText(t(prompt));send.mutate(t(prompt));}}>{t(prompt)}</button>)}</div>
    <form className="chat-entry" onSubmit={e=>{e.preventDefault();if(text.trim()&&!send.isPending)send.mutate(text.trim());}}>
      <input aria-label={t("Ask a question")} placeholder={t("Ask a question")} maxLength={2500} value={text} onChange={e=>setText(e.target.value)}/>
      <button className="button primary icon-button" aria-label={t("Send")} disabled={send.isPending||!text.trim()}><Icon name="send"/></button></form>
    {send.error&&<p className="inline-error" role="alert">{parseError(send.error)}</p>}
  </section>;
}
export function OnlineMap(){
  const cache=useQueryClient();
  const [selection,update]=useState<ScanArea>(lastSelection),[drawing,setDrawing]=useState(false),[tab,setTab]=useState<"scan"|"chat">("scan");
  const [target, setTarget] = useState<Position | null>(null);
  function setSelection(patch:Partial<ScanArea>){const value={...selection,...patch};lastSelection=value;update(value);start.reset();}
  const job=useQuery({queryKey:["onlineScan"],queryFn:async()=>(await api.get<OnlineJob>("/scan")).data,
    refetchInterval:q=>q.state.data?.status==="running"?700:false});
  const start=useMutation({mutationFn:async()=>(await api.post<OnlineJob>("/scan",selection)).data,onSuccess:v=>{cache.setQueryData(["onlineScan"],v);setDrawing(false);}});
  const cancel=useMutation({mutationFn:async()=>(await api.post<OnlineJob>("/cancel")).data,onSuccess:v=>cache.setQueryData(["onlineScan"],v)});
  const state=job.data,busy=state?.status==="running"||start.isPending;
  const result=state?.status==="ready"&&same(selection,state.result.request)?state.result:null;
  const [w,h]=sizeInMetres(selection.bounds);
  const today=new Date().toISOString().slice(0,10);
  const valid=validScanArea(selection,today);
  const {lang}=usePreferences();
  const dates=useMemo(()=>result?.dates.map(date),[result,lang]);
  return <div className="online-workspace">
    <header className="online-heading">
      <span className="feature-icon"><Icon name="globe" /></span><h1>{t("Online Map")}</h1>
      <CoordinateSearch disabled={busy} find={point => {
        setDrawing(false);
        setTarget(point);
        setSelection({ bounds: areaAround(point) });
      }} />
    </header>
    <div className="online-body"><Atlas bounds={selection.bounds} target={target} setBounds={bounds => {
      setTarget(null);
      setSelection({ bounds });
    }} result={result} drawing={drawing} setDrawing={setDrawing} busy={busy} />
    <aside className="online-inspector"><div className="side-switch"><button className={tab==="scan"?"selected":""} onClick={()=>setTab("scan")}><Icon name="satellite"/>{t("Scan")}</button>
      <button className={tab==="chat"?"selected":""} onClick={()=>setTab("chat")}><Icon name="chat"/>{t("Assistant")}</button></div>
      <div className="scan-pane" hidden={tab!=="scan"}><h2>{t("Selected area")}</h2>
        <div className="roi-measure"><Icon name="boundary"/><strong>{number(w/1000)} × {number(h/1000)} {t("km")}</strong></div>
        <small className="bounds-text">{selection.bounds.map(n=>n.toFixed(4)).join(" · ")}</small>
        <div className="online-dates">{(["before","after"] as const).map((key,i)=><label key={key}>{t(i?"Second scene":"First scene")}
          <input type="date" value={selection[key]} min="2015-06-23" max={today} disabled={busy} onChange={e=>setSelection({[key]:e.target.value})}/></label>)}</div>
        <p className="muted">{t("Date window")}</p>
        <button className="button primary scan-button" disabled={!valid||busy||drawing} onClick={()=>start.mutate()}><Icon name="run"/>{t(busy?"Scanning…":"Scan area")}</button>
        {busy&&<div className="scan-progress" role="status">{t(steps[state?.status==="running"?state.step:"catalog"])}
          <button className="text-button" disabled={cancel.isPending} onClick={()=>cancel.mutate()}>{t("Cancel")}</button></div>}
        {(start.error||cancel.error||job.error||state?.status==="error")&&<p className="inline-error" role="alert">{state?.status==="error"?onlineError(state.code):parseError(start.error??cancel.error??job.error)}</p>}
        {result&&<section className="online-results"><h2>{t("Scan results")}</h2>
          <div className="result-numbers"><div><strong>{number(result.sites.length)}</strong><small>{t("Candidate sites")}</small></div>
            <div><strong>{number(result.usable*100)}%</strong><small>{t("Measured coverage")}</small></div></div>
          <div className="scene-pair">{result.images.map((img,i)=><figure key={i}><img src={img} alt={t(i?"after satellite image":"before satellite image")}/><figcaption title={result.scenes[i]}>{dates?.[i]}</figcaption></figure>)}</div>
          <p className="muted">{number(result.areaKm2)} {t("km²")} · EPSG:{result.epsg} · {t("Requires review")}</p>
          <button className="button" onClick={()=>exportOnline(result)}><Icon name="export"/>{t("Save GeoJSON")}</button></section>}
        <p className="source-note">{t("After scanning, drag the divider to compare the two acquisitions.")}</p></div>
      <div hidden={tab!=="chat"} className="chat-container"><Chat selection={selection}/></div>
    </aside></div>
  </div>;
}
