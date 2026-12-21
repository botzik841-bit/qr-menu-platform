// Offline disaster-recovery drill: synthetic tenants, two fresh local databases,
// local R2 emulation, no remote option, no secrets/IDs from the repository.
import assert from "node:assert/strict";
import {createHash,randomBytes} from "node:crypto";
import {execFileSync} from "node:child_process";
import {mkdtemp,mkdir,readFile,writeFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {dirname,join} from "node:path";
import {fileURLToPath} from "node:url";
import {getPlatformProxy} from "wrangler";
import worker from "../src/index.js";

const project=dirname(dirname(fileURLToPath(import.meta.url)));
const root=await mkdtemp(join(tmpdir(),"qr-menu-tr-recovery-"));
const source=join(root,"source"),target=join(root,"target"),backup=join(root,"backup");
const wrangler=join(project,"node_modules/wrangler/bin/wrangler.js");
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
const token=randomBytes(32).toString("hex");
const limiter={limit:async()=>({success:true})};
const origin="https://local-recovery.example.test";
const config=dir=>join(dir,"wrangler.jsonc");
const state=dir=>join(dir,".wrangler/state/v3");
const configBody={
 name:"qr-menu-chr-tr-recovery-drill",compatibility_date:"2026-12-01",
 workers_dev:false,preview_urls:false,
 d1_databases:[{binding:"DB",database_name:"qr-menu-chr-tr-recovery-drill",database_id:"00000000-0000-4000-8000-000000000000",remote:false,migrations_dir:join(project,"migrations")}],
 r2_buckets:[{binding:"MEDIA",bucket_name:"qr-menu-chr-tr-recovery-drill-media",remote:false}]
};
let from,to;
function cli(dir,...args){
 // Use an empty HOME and an allowlisted environment. No live Cloudflare config,
 // account ID, token, user-supplied path or argument is accepted.
 execFileSync(process.execPath,[wrangler,"d1",...args,"--local","--config",config(dir)],{
  cwd:dir,env:{PATH:process.env.PATH,HOME:join(root,"home"),XDG_CONFIG_HOME:join(root,"home"),WRANGLER_SEND_METRICS:"false",CI:"true"},
  stdio:["ignore","pipe","pipe"],timeout:180000
 });
}
async function connect(dir){
 const proxy=await getPlatformProxy({configPath:config(dir),persist:{path:state(dir)}});
 return {proxy,env:{...proxy.env,MARKET:"TR",ADMIN_TOKEN:token,ADMIN_AUTH_RATE_LIMITER:limiter,ANALYTICS_VIEW_LIMITER:limiter,ANALYTICS_ACTION_LIMITER:limiter}};
}
function client(env){
 let cookie="";
 const call=(path,method="GET",body,headers={})=>worker.fetch(new Request(origin+path,{method,headers:{origin,...(cookie?{cookie}:{}),...(body!==undefined&&!(body instanceof FormData)?{"content-type":"application/json"}:{}),...headers},...(body===undefined?{}:{body:body instanceof FormData?body:JSON.stringify(body)})}),env);
 const json=async(path,method="GET",body,status=200,headers={})=>{const r=await call(path,method,body,headers);assert.equal(r.status,status,path);return r.json();};
 const login=async (email,password)=>{const r=await call("/api/auth/login","POST",{email,password});assert.equal(r.status,200);cookie=r.headers.get("set-cookie").split(";")[0];return cookie;};
 return {call,json,login,setCookie:v=>cookie=v};
}
async function objects(bucket){
 const result=[];let cursor;
 do{const page=await bucket.list({limit:1000,...(cursor?{cursor}:{})});result.push(...page.objects);cursor=page.truncated?page.cursor:undefined;}while(cursor);
 return result;
}
const owner="owner@example.invalid",other="other@example.invalid";
const password=randomBytes(24).toString("hex");
const path="/api/owner/drill-cafe",pub="/api/public/drill-cafe/menu";
const firstPhoto=await readFile(join(project,"public/commercial-demo-photos/dish-1.jpg"));
const photo=await readFile(join(project,"public/commercial-demo-photos/dish-2.jpg"));
assert.notEqual(sha(photo),sha(firstPhoto));
try{
 for(const dir of [source,target,backup,join(root,"home")])await mkdir(dir,{mode:0o700});
 for(const dir of [source,target])await writeFile(config(dir),JSON.stringify(configBody),{mode:0o600});
 console.log("1/5: apply migrations in isolated local D1");
 cli(source,"migrations","apply","DB");
 from=await connect(source);
 const a=client(from.env),admin={authorization:"Bearer "+token};
 for(const [slug,email] of [["drill-cafe",owner],["drill-other",other]]){
  await a.json("/api/admin/onboard","POST",{slug,name:slug==="drill-cafe"?"Çınar Kafe":"Diğer Kafe",email,password,plan_key:"premium",offer_version:3},201,admin);
 }
 const oldCookie=await a.login(owner,password);
 const initial=(await a.json(path)).menu;
 await a.json(path+"/menu","PUT",{expected_version:initial.version,sections:[{id:"sicak",title:"Sıcak yemekler",group:"kitchen",items:[["İçli köfte","125,50"],["Çorba","80"]]}]});
 const upload=async(bytes)=>{
  const m=(await a.json(path)).menu;
  const form=new FormData();form.append("file",new Blob([bytes],{type:"image/jpeg"}),"dish.jpg");form.append("dish_id",m.sections[0].items[0][6]);form.append("expected_version",String(m.version));
  return a.json(path+"/media","POST",form,201);
 };
 const retired=await upload(firstPhoto),live=await upload(photo);
 assert.equal((await a.call(retired.image_url)).status,404);
 assert.equal((await a.call(live.image_url)).status,200);
 const before=await a.json(pub);
 assert.equal(before.restaurant.currency,"₺");
 assert.equal(before.sections[0].items[0][5],live.image_url);
 assert.equal((await a.call("/api/owner/drill-other")).status,404);
 await a.call("/api/public/drill-cafe/analytics","POST",{kind:"view"});
 const expectedAnalytics=await a.json(path+"/analytics?days=7");
 assert.equal(expectedAnalytics.total,1);
 const references=(await from.env.DB.prepare("SELECT r2_key FROM media UNION ALL SELECT r2_key FROM retired_media ORDER BY r2_key").all()).results.map(x=>x.r2_key);
 assert.equal(references.length,2);
 console.log("2/5: copy all local R2 objects with bytes, metadata and SHA-256; export local D1");
 // No concurrent writers in this synthetic fixture. Production needs a separate,
 // consistent snapshot strategy; this sequence is not a live backup procedure.
 const entries=[];
 for(const [index,info] of (await objects(from.env.MEDIA)).entries()){
  const obj=await from.env.MEDIA.get(info.key);assert.ok(obj);
  const bytes=Buffer.from(await obj.arrayBuffer()),file="object-"+index+".bin";
  await writeFile(join(backup,file),bytes,{mode:0o600});
  entries.push({key:info.key,file,size:bytes.length,sha256:sha(bytes),httpMetadata:obj.httpMetadata,customMetadata:obj.customMetadata});
 }
 assert.deepEqual(entries.map(x=>x.key).sort(),references);
 assert.equal(new Set(entries.map(e=>e.sha256)).size,2);
 await from.proxy.dispose();from=null;
 const sql=join(backup,"database.sql");
 cli(source,"export","DB","--output",sql);
 const sqlBytes=await readFile(sql);
 const manifest={format:"TR-local-recovery-fixture-v1",database:{size:sqlBytes.length,sha256:sha(sqlBytes)},objects:entries};
 await writeFile(join(backup,"manifest.json"),JSON.stringify(manifest),{mode:0o600});
 console.log("3/5: verify checksum and import into separate local D1; restore R2");
 const loaded=JSON.parse(await readFile(join(backup,"manifest.json"),"utf8"));
 assert.equal(sha(await readFile(sql)),loaded.database.sha256);
 cli(target,"execute","DB","--file",sql);
 to=await connect(target);
 assert.equal((await objects(to.env.MEDIA)).length,0);
 for(const e of loaded.objects){
  const bytes=await readFile(join(backup,e.file));assert.equal(bytes.length,e.size);assert.equal(sha(bytes),e.sha256);
  await to.env.MEDIA.put(e.key,bytes,{httpMetadata:e.httpMetadata,customMetadata:e.customMetadata});
  const restored=await to.env.MEDIA.get(e.key);
  assert.equal(sha(Buffer.from(await restored.arrayBuffer())),e.sha256);
  assert.deepEqual(restored.httpMetadata,e.httpMetadata);assert.deepEqual(restored.customMetadata,e.customMetadata);
 }
 assert.equal((await objects(to.env.MEDIA)).length,2);
 const foreignKeys=await to.env.DB.prepare("PRAGMA foreign_key_check").all();
 assert.deepEqual(foreignKeys.results,[]);
 // Restore never reuses potentially revoked historical sessions.
 await to.env.DB.prepare("DELETE FROM sessions").run();
 console.log("4/5: verify restored public menu and owner; revoked sessions, tenant and retired-media isolation");
 const restored=client(to.env);restored.setCookie(oldCookie);
 assert.equal((await restored.call(path)).status,401);
 await restored.login(owner,password);
 assert.deepEqual((await restored.json(pub)),before);
 assert.equal((await restored.call("/api/owner/drill-other")).status,404);
 assert.equal((await restored.call(retired.image_url)).status,404);
 const response=await restored.call(live.image_url);
 assert.equal(response.status,200);assert.equal(response.headers.get("content-type"),"image/jpeg");assert.equal(sha(Buffer.from(await response.arrayBuffer())),sha(photo));
 assert.equal((await restored.call(live.image_url.replace("drill-cafe","drill-other"))).status,404);
 assert.equal((await restored.json(path+"/analytics?days=7")).total,1);
 assert.equal((await restored.json("/api/owner")).restaurants[0].slug,"drill-cafe");
 assert.equal((await restored.json("/api/public/drill-other/menu")).restaurant.name,"Diğer Kafe");
 console.log("5/5: edit recovered menu; original QR path remains unchanged");
 const draft=(await restored.json(path)).menu;
 draft.sections[0].items[0][1]="140";
 await restored.json(path+"/menu","PUT",{expected_version:draft.version,sections:draft.sections});
 const changed=await restored.json(pub);
 assert.equal(Number(changed.sections[0].items[0][1]),140);assert.equal(changed.sections[0].items[0][5],live.image_url);
 console.log("PASS: local D1 SQL export/import, two tenant records, active and retired R2 photos, SHA-256, metadata, sessions, analytics, stable QR path and post-restore edit.");
}finally{
 await Promise.allSettled([from?.proxy.dispose(),to?.proxy.dispose()]);
 await rm(root,{recursive:true,force:true});
}
