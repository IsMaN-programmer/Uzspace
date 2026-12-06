import { fromUrl } from "geotiff";
import proj4 from "proj4";
import { detect, type LandContext } from "./detection.js";
import { displayReflectance } from "./reflectance.js";
import { areaOf, boundsOf, contains } from "../server/geometry.js";
import { onlineWindowDays, validBounds, type ScanArea, type OnlineResult } from "./online.js";
import type { Bounds, Grid, MultiPolygon, Position } from "./model.js";

export type RasterImage = {width:number; height:number; pixels:Uint8ClampedArray<ArrayBuffer>};
export type EncodeRaster = (image: RasterImage) => string | Promise<string>;

type Asset = { href: string; "raster:bands"?: { scale?: number; offset?: number; nodata?: number }[] };
type Scene = { id: string; collection: string; geometry: { type: string; coordinates: unknown };
  properties: { datetime: string; "proj:epsg": number; "eo:cloud_cover": number; "grid:code": string; "earthsearch:boa_offset_applied"?: boolean };
  assets: Record<string, Asset> };
const bands = ["blue","green","red","nir","swir16","swir22"] as const;
const day = 86_400_000;
const ring = ([w,s,e,n]: Bounds): Position[] => [[w,s],[e,s],[e,n],[w,n],[w,s]];
const dateOf = (s: Scene) => s.properties.datetime.slice(0,10);

async function retryRead<T>(read:()=>Promise<T>):Promise<T>{
  for(let attempt=0;;attempt++){
    try{return await read();}catch(e){
      if(attempt>=2 || e instanceof Error&&["source","coverage"].includes(e.message))throw e;
      await new Promise(resolve=>setTimeout(resolve,500*(attempt+1)));
    }
  }
}
async function scenes(bounds: Bounds, date: string): Promise<Scene[]> {
  const time = Date.parse(date);
  const dateShift = (days: number) => new Date(time + days*day).toISOString().slice(0,10);
  const query = new URLSearchParams({ collections: "sentinel-2-c1-l2a,sentinel-2-l2a", bbox: bounds.join(","),
    datetime: dateShift(-onlineWindowDays) + "T00:00:00Z/" + dateShift(onlineWindowDays) + "T23:59:59Z", limit: "100" });
  const items = await retryRead(async()=>{
    const response=await fetch("https://earth-search.aws.element84.com/v1/search?"+query,{signal:AbortSignal.timeout(20_000)});
    if(!response.ok)throw new Error("catalog");
    return (await response.json() as {features:Scene[]}).features;
  });
  return items.filter(item => {
    const epsg = item.properties["proj:epsg"];
    if (!((epsg >= 32601 && epsg <= 32660) || (epsg >= 32701 && epsg <= 32760))) return false;
    const geometry = item.geometry.type === "Polygon" ? [item.geometry.coordinates] : item.geometry.coordinates;
    return [...bands,"scl"].every(name => item.assets[name]) && ring(bounds).every(p => contains(p, geometry as MultiPolygon));
  });
}

function windowFor(scene: Scene, bounds: Bounds) {
  const epsg = scene.properties["proj:epsg"];
  const projection = proj4("+proj=utm +zone=" + (epsg%100) + (epsg>=32700?" +south":"") + " +datum=WGS84 +units=m +no_defs", "EPSG:4326");
  const geographic = (p: Position) => projection.forward(p) as Position;
  const boundary: MultiPolygon = [[ring(bounds).map(p => projection.inverse(p) as Position)]];
  const [w,s,e,n] = boundsOf(boundary);
  const west=Math.floor(w/20)*20, north=Math.ceil(n/20)*20;
  const grid: Grid = {west,north,width:(Math.ceil(e/20)*20-west)/10,height:(north-Math.floor(s/20)*20)/10,pixel:10};
  return { grid, boundary, geographic, projected:(p:Position)=>projection.inverse(p) as Position, epsg };
}

async function bandWindow(scene: Scene, name: string, grid: Grid): Promise<Uint16Array> {
  const asset = scene.assets[name];
  const url = new URL(asset.href);
  if (url.protocol !== "https:" || !["sentinel-cogs.s3.us-west-2.amazonaws.com","e84-earth-search-sentinel-data.s3.us-west-2.amazonaws.com"].includes(url.host)) throw new Error("source");
  const signal = AbortSignal.timeout(55_000);
  const tiff = await fromUrl(url.href, {blockSize: 65536, cacheSize: 64}, signal);
  try {
    const image = await tiff.getImage();
    const [west,north] = image.getOrigin(), [dx,dy] = image.getResolution();
    const x=Math.round((grid.west-west)/dx), y=Math.round((grid.north-north)/dy);
    const width=Math.round(grid.width*10/dx), height=Math.round(grid.height*10/-dy);
    if (x<0 || y<0 || x+width>image.getWidth() || y+height>image.getHeight() ||
        Math.abs(west+x*dx-grid.west)>.05 || Math.abs(north+y*dy-grid.north)>.05) throw new Error("coverage");
    const values = await image.readRasters({window:[x,y,x+width,y+height],samples:[0],interleave:true,signal}) as Uint16Array | Uint8Array;
    const calibration = asset["raster:bands"]?.[0];
    const offset = scene.properties["earthsearch:boa_offset_applied"] ? 0 : calibration?.offset ?? 0;
    const scale = calibration?.scale ?? .0001, nodata=calibration?.nodata ?? 0;
    const pixels = new Uint16Array(grid.width*grid.height);
    for(let r=0;r<grid.height;r++) for(let c=0;c<grid.width;c++) {
      const col = Math.max(0,Math.min(width-1,(c+.5)*width/grid.width-.5));
      const row = Math.max(0,Math.min(height-1,(r+.5)*height/grid.height-.5));
      const p = r*grid.width+c;
      if (name==="scl") { pixels[p]=values[Math.round(row)*width+Math.round(col)]; continue; }
      const x0=Math.floor(col), x1=Math.ceil(col), y0=Math.floor(row), y1=Math.ceil(row);
      const v00=values[y0*width+x0],v01=values[y0*width+x1],v10=values[y1*width+x0],v11=values[y1*width+x1];
      if ([v00,v01,v10,v11].includes(nodata)) { pixels[p]=65535; continue; }
      const fx=col-x0,fy=row-y0;
      const dn=(v00*(1-fx)+v01*fx)*(1-fy)+(v10*(1-fx)+v11*fx)*fy;
      pixels[p]=Math.min(10000,Math.max(0,Math.round((dn*scale+offset)*10000)));
    }
    return pixels;
  } finally { await tiff.close(); }
}
async function readBands(scene: Scene, grid: Grid) {
  const data = new Uint16Array(grid.width*grid.height*6);
  for(let first=0;first<6;first+=2) {
    await Promise.all(bands.slice(first,first+2).map(async (band, i) => {
      const values = await retryRead(()=>bandWindow(scene,band,grid));
      for(let p=0;p<values.length;p++) data[6*p+first+i]=values[p];
    }));
  }
  return data;
}
function mapImages(a:Uint16Array,b:Uint16Array,grid:Grid,bounds:Bounds,projected:(p:Position)=>Position):[RasterImage,RasterImage] {
  // Leaflet places image overlays on a Web Mercator grid. Sample both UTM scenes at those pixel centres.
  const [w,s,e,n]=bounds;
  const mercatorY=(lat:number)=>Math.asinh(Math.tan(lat*Math.PI/180));
  const top=mercatorY(n), bottom=mercatorY(s);
  const width=Math.max(1,Math.round((e-w)*111320*Math.cos((s+n)*Math.PI/360)/grid.pixel));
  const height=Math.max(1,Math.round((n-s)*111320/grid.pixel));
  const image = (): RasterImage => ({width,height,pixels:new Uint8ClampedArray(width*height*4)});
  const frames:[RasterImage,RasterImage]=[image(),image()],periods=[a,b];
  for(let row=0;row<height;row++){
    const lat=Math.atan(Math.sinh(top-(row+.5)*(top-bottom)/height))*180/Math.PI;
    for(let col=0;col<width;col++){
      const [x,y]=projected([w+(col+.5)*(e-w)/width,lat]);
      const gx=Math.floor((x-grid.west)/grid.pixel),gy=Math.floor((grid.north-y)/grid.pixel);
      if(gx<0||gy<0||gx>=grid.width||gy>=grid.height)continue;
      const offset=(gy*grid.width+gx)*6,i=(row*width+col)*4;
      for(let side=0;side<2;side++){
        const data=periods[side],rgba=frames[side].pixels;
        if(data[offset]===65535||data[offset+1]===65535||data[offset+2]===65535)continue;
        for(let k=0;k<3;k++)rgba[i+k]=displayReflectance(data[offset+2-k]);
        rgba[i+3]=255;
      }
    }
  }
  return frames;
}

const usableLand = (value:number) => value === 4 || value === 5 || value === 7;

export async function scanOnline(request: ScanArea, progress: (stage: string) => void, encode: EncodeRaster,
  context?: (grid: Grid, epsg: number, a: string, b: string) => Promise<LandContext | null>): Promise<OnlineResult> {
  if(!validBounds(request.bounds) || request.before>=request.after) throw new Error("selection");
  progress("catalog");
  const [old,newer] = await Promise.all([scenes(request.bounds,request.before),scenes(request.bounds,request.after)]);
  const pairs = old.flatMap(a=>newer.filter(b=>dateOf(b)>dateOf(a) && a.collection===b.collection &&
    a.properties["grid:code"]===b.properties["grid:code"] && a.properties["proj:epsg"]===b.properties["proj:epsg"]).map(b=>{
      const distance=(Math.abs(Date.parse(dateOf(a))-Date.parse(request.before))+Math.abs(Date.parse(dateOf(b))-Date.parse(request.after)))/day;
      return {a,b,score:distance*1000 + (a.properties["eo:cloud_cover"]+b.properties["eo:cloud_cover"])/2 + (a.collection==="sentinel-2-c1-l2a"?0:.005)};
    })).sort((a,b)=>a.score-b.score);
  const tried=new Set<string>();
  for (const {a,b} of pairs) {
    const pairKey=a.properties["grid:code"]+dateOf(a)+dateOf(b);
    if(tried.has(pairKey)) continue;
    if(tried.size>=5) break;
    tried.add(pairKey);
    const {grid,boundary,geographic,projected,epsg}=windowFor(a,request.bounds);
    progress("quality");
    const [qa,qb]=await Promise.all([a,b].map(async scene=>Uint8Array.from(await retryRead(()=>bandWindow(scene,"scl",grid)))));
    const eligible=new Uint8Array(qa.length);
    let total=0, clear=0;
    for(let p=0;p<qa.length;p++){
      const col=p%grid.width,row=(p-col)/grid.width;
      if(!contains([grid.west+(col+.5)*10,grid.north-(row+.5)*10],boundary)) continue;
      total++;
      if(usableLand(qa[p])&&usableLand(qb[p])){eligible[p]=1;clear++;}
    }
    if(!total || clear/total<.60) continue;
    progress("bands");
    const [first,last]=await Promise.all([a,b].map(scene=>readBands(scene,grid)));
    for(let p=0;p<eligible.length;p++){
      if(!eligible[p])continue;
      for(let band=0;band<bands.length;band++){
        if(first[6*p+band]===65535 || last[6*p+band]===65535){clear--;break;}
      }
    }
    if(clear/total<.6)continue;
    progress("detect");
    const land = await context?.(grid, epsg, dateOf(a), dateOf(b)) ?? null;
    const sites=detect(first,last,qa,qb,{grid,boundary},land,()=>{},geographic).filter(v=>!v.fieldLike);
    const [before, after] = mapImages(first,last,grid,request.bounds,projected);
    return {request,dates:[dateOf(a),dateOf(b)],scenes:[a.id,b.id],epsg,usable:clear/total,areaKm2:areaOf(boundary)/1e6,
      images:[await encode(before),await encode(after)],
      sites:sites.map(site=>({id:site.id,areaM2:site.areaM2,location:site.location,
        geometry:site.polygons.map(poly=>poly.map(ring=>ring.map(geographic)))}))};
  }
  throw new Error(tried.size?"clouds":"no-scenes");
}
