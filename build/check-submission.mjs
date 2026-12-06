import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { contains, areaOf, boundsOf, withinDistance } from "../dist/server/geometry.js";
import { decodeGeometry } from "../dist/server/geopackage.js";
import { readReferences } from "../dist/server/dataset.js";
import { matchDistance, minimumArea, categories } from "../dist/shared/model.js";

// Check the files a reviewer receives, including a fresh match against the written geometry.
const folder=process.argv[2] ?? "outputs";
const pack=process.argv[3] ?? "data/new-tashkent";
const queue=JSON.parse(await readFile(join(folder,"review_queue.geojson"),"utf8"));
const metrics=new Map((await readFile(join(folder,"summary_metrics.csv"),"utf8")).trim().split(/\r?\n/).slice(1)
  .map(row=>{const [name,value]=row.split(",");return [name,Number(value)];}));
const rows=(await readFile(join(folder,"validation_results.csv"),"utf8")).trim().split(/\r?\n/).slice(1).map(row=>row.split(","));
const db=new DatabaseSync(join(folder,"candidate_sites.gpkg"),{readOnly:true});
try {
  assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check,"ok");
  assert.equal(db.prepare("SELECT srs_id FROM gpkg_geometry_columns WHERE table_name='candidate_sites'").get().srs_id,32642);
  const polygons=db.prepare("SELECT site_id,geom,area_m2,priority_rank,status FROM candidate_sites ORDER BY priority_rank").all();
  assert.equal(polygons.length,queue.features.length);
  assert.equal(polygons.length,metrics.get("candidate_change_sites_count"));
  let sum=0;
  const spatial=polygons.map((row,index)=>{
    const shape=decodeGeometry(row.geom);assert.equal(shape.type,"polygons");
    const item=queue.features[index], p=item.properties;
    assert.equal(row.site_id,p.site_id);assert.equal(row.status,"requires_review");assert.equal(row.status,p.status);
    assert.equal(row.priority_rank,index+1);assert.equal(row.priority_rank,p.priority_rank);
    assert.ok(row.area_m2>=minimumArea);assert.equal(row.area_m2,p.area_m2);
    assert.ok(Math.abs(areaOf(shape.polygons)-p.area_m2)<.011);assert.ok(contains([p.lon,p.lat],item.geometry.coordinates));
    sum+=p.area_m2;
    return {bounds:boundsOf(shape.polygons),polygons:shape.polygons};
  });
  assert.equal(sum,metrics.get("candidate_change_total_area_m2"));
  assert.ok(Math.abs(sum/10000-metrics.get("candidate_change_total_area_ha"))<.00006);
  const refs=readReferences(pack,"validation");assert.equal(refs.length,26);assert.equal(rows.length,26);
  const byId=new Map(rows.map(r=>[r[0],r]));assert.equal(byId.size,26);const totals=new Map();
  for(const p of refs){
    const [x,y]=p.position;
    const flagged=spatial.some(({bounds:[w,s,e,n],polygons})=>x>=w-matchDistance&&y>=s-matchDistance&&x<=e+matchDistance&&y<=n+matchDistance&&withinDistance(p.position,polygons,matchDistance));
    const category=p.label==="uncertain"?"Uncertain case":p.label==="unchanged"?(flagged?"False positive":"Correctly unchanged"):(flagged?"Supported detection":"Missed change");
    assert.deepEqual(byId.get(p.id),[p.id,p.label,flagged?"requires_review":"not_flagged",category]);
    totals.set(category,(totals.get(category)??0)+1);
  }
  const fields=["diag_supported_detections","diag_false_positives","diag_missed_changes","diag_correctly_unchanged","diag_uncertain_cases"];
  categories.forEach((cat,i)=>assert.equal(metrics.get(fields[i]),totals.get(cat)??0));
  console.log(polygons.length+" sites, "+sum+" m², all 26 reference matches and five category counts verified.");
} finally {db.close();}
