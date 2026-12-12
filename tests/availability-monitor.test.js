import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import worker,{runMonitor,PREVIEW_SLUG,MONITOR_CRON} from "../src/availability-monitor.js";
const json=data=>Response.json(data);
function fixture({failPreview=false,failProduction=false,badPhoto=false}={}){
 const requests=[],logs=[];
 const fetcher=async(url,options)=>{
   const u=new URL(url);requests.push([u.hostname,u.pathname,options.method]);
   assert.ok(["GET","HEAD"].includes(options.method));assert.equal(options.redirect,"error");assert.equal(options.headers,undefined);
   const prod=u.hostname==="qr-menu-platform-prod.botzik841.workers.dev";
   assert.ok(prod||u.hostname==="dev-qr-menu-platform.botzik841.workers.dev");
   if(u.pathname==="/api/health")return (prod?failProduction:failPreview)?new Response(null,{status:503}):json({ok:true,database:"connected",media:"configured"});
   assert.equal(prod,false,"production only receives health GET");
   if(u.pathname==="/api/public/"+PREVIEW_SLUG+"/menu")return json({restaurant:{template_key:"minimal"},sections:[{items:[["Dish",250,null,null,null,"/media/"+PREVIEW_SLUG+"/abc123"]]}]});
   if(u.pathname==="/"+PREVIEW_SLUG)return new Response('<main id="content"></main>');
   assert.equal(options.method,"HEAD");
   return new Response(null,{status:badPhoto?404:200,headers:{"content-type":"image/png"}});
 };
 return {requests,logs,fetcher,logger:{log:m=>logs.push(["log",JSON.parse(m)]),error:m=>logs.push(["error",JSON.parse(m)])}};
}
test("scheduled monitor checks Preview menu and R2 image plus read-only Production health",async()=>{
 const f=fixture(),report=await runMonitor({...f,scheduledTime:0});
 assert.equal(report.ok,true);assert.equal(report.scheduledAt,"1970-01-01T00:00:00.000Z");
 assert.equal(report.targets[0].photoChecked,true);assert.equal(report.targets[1].photoChecked,false);
 assert.equal(f.requests.length,5);assert.equal(f.logs[0][0],"log");
});
test("monitor reports each failure independently without suppressing the healthy target",async()=>{
 for(const opts of [{failPreview:true},{failProduction:true},{badPhoto:true},{failPreview:true,failProduction:true}]){
  const f=fixture(opts),report=await runMonitor(f);
  assert.equal(report.ok,false);assert.equal(f.logs[0][0],"error");
  assert.equal(report.targets[0].ok,!(opts.failPreview||opts.badPhoto));assert.equal(report.targets[1].ok,!opts.failProduction);
  assert.ok(f.requests.some(r=>r[0]==="qr-menu-platform-prod.botzik841.workers.dev"));
 }
});
test("monitor has a single 15-minute cron and no public route, data binding or credential",async()=>{
 const config=JSON.parse(readFileSync(new URL("../wrangler.availability-monitor.jsonc",import.meta.url),"utf8"));
 assert.deepEqual(config.triggers.crons,[MONITOR_CRON]);assert.equal(config.workers_dev,false);assert.equal(config.preview_urls,false);
 assert.deepEqual(Object.keys(config).sort(),["name","main","compatibility_date","workers_dev","preview_urls","observability","triggers"].sort());
 assert.equal((await worker.fetch()).status,404);
});
