import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync,existsSync,readdirSync} from "node:fs";
import {createHash} from "node:crypto";
import {Script,runInNewContext} from "node:vm";
import worker from "../src/index.js";
import {commercialDemo} from "../src/commercial-demo.js";
const root=new URL("../",import.meta.url);
const read=p=>readFileSync(new URL(p,root),"utf8");
const themes=["luxury","minimal","modern","warm","cartel","bistro"];
test("Turkey config has no live infrastructure or deployment workflows",()=>{
 const c=JSON.parse(read("wrangler.jsonc"));
 assert.equal(c.name,"qr-menu-chr-tr-local");assert.equal(c.vars.MARKET,"TR");
 assert.equal(c.workers_dev,false);assert.equal(c.preview_urls,false);
 assert.equal(c.d1_databases[0].database_id,"00000000-0000-4000-8000-000000000000");
 assert.equal(c.d1_databases[0].remote,false);assert.equal(c.r2_buckets[0].remote,false);
 assert.equal(c.vars.PUBLIC_WHATSAPP,"");assert.equal(c.vars.PUBLIC_INSTAGRAM,"qr.menu.turkiye");
 assert.ok(!existsSync(new URL(".github/workflows",root))||readdirSync(new URL(".github/workflows",root)).length===0);
 assert.ok(!existsSync(new URL("wrangler.production.jsonc",root)));
 assert.ok(!existsSync(new URL("wrangler.preview.jsonc",root)));
 assert.doesNotMatch(read("migrations/0002_seed_cartel.sql"),/INSERT\s+INTO/i);
 assert.ok(!existsSync(new URL("public/menus/cartel.json",root)));
});
test("five local screens have Turkish labels and preserve approved CSS with verified Turkish mobile fixes",()=>{
 const styles=CSS_HASHES;
 for(const [f,hash] of Object.entries(styles)){
  const html=read("public/"+f+".html");
  assert.match(html,/<html lang="tr"/);
  assert.doesNotMatch(html,/[А-Яа-яЁё₽]/);
  assert.equal(createHash("sha256").update([...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m=>m[1]).join("\n")).digest("hex"),hash,f);
  for(const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g))new Script(m[1]);
 }
});
test("read-only embed uses Turkish demo data; only the exact demo route allows same-origin framing",async()=>{
 const html=read("public/menu.html");
 const env={ASSETS:{fetch:async()=>new Response(html,{headers:{"content-type":"text/html"}})}};
 for(const theme of themes){
  const data=commercialDemo(theme);assert.equal(data.restaurant.currency,"₺");assert.equal(data.sections.flatMap(x=>x.items).length,6);
  assert.doesNotMatch(JSON.stringify(data),/[А-Яа-яЁё₽]/);
  for(const dish of data.sections.flatMap(x=>x.items)){
   const bytes=readFileSync(new URL("public"+dish[5],root));assert.equal(bytes[0],255);assert.equal(bytes[1],216);
  }
  const embed=await worker.fetch(new Request("https://example.test/platform/embed/"+theme),env);
  assert.equal(embed.status,200);assert.equal(embed.headers.get("x-frame-options"),"SAMEORIGIN");
  assert.match(embed.headers.get("content-security-policy"),/frame-ancestors 'self'/);
  assert.match(await embed.text(),/window.__QR_MENU_DEMO_THEME__/);
  const page=await worker.fetch(new Request("https://example.test/platform/demo/"+theme),env);
  assert.equal(page.headers.get("x-frame-options"),"DENY");
 }
 for(const path of ["/platform/embed/unknown","/platform-admin","/login","/dashboard"]){
  const r=await worker.fetch(new Request("https://example.test"+path),env);assert.equal(r.headers.get("x-frame-options"),"DENY");
 }
 const post=await worker.fetch(new Request("https://example.test/platform/embed/luxury",{method:"POST"}),env);
 assert.equal(post.status,405);assert.equal(post.headers.get("x-frame-options"),"DENY");
});

const CSS_HASHES={
  "dashboard": "d4963e03b31ef3428980bb9ce90d8a99bdc54f5046f7ba304d61f6572de46843",
  "menu": "452c744d1e44c56c9bdb3898c99136a74788b86f241991be351925d0322700e3",
  "login": "0e2165fc9a46220cc6ad4e54379baf75854106178f2623eecb73d0d153d81426",
  "platform-admin": "b46141764cda2cbba66b4cd3d8a523c42ef9450997bdc15ec73eedecb34ef914",
  "platform-info": "2287396b2731ed5473baa8f8ea84f991c71a04093f5558cf754506a6889b970a"
};
test("local-only worker-first routing serves QR bundle and canonical pages without a remote fallback", async()=>{
 const requested=[];
 const env={ASSETS:{fetch:async req=>{
  const path=new URL(req.url).pathname;requested.push(path);
  if(path.startsWith("/commercial-demo-photos/"))return new Response("",{status:404});
  return new Response("asset",{headers:{"content-type":"text/html"}});
 }}};
 for(const path of ["/qr-code.js","/login","/dashboard","/platform-admin","/demo"]){
  const r=await worker.fetch(new Request("https://example.test"+path),env);assert.equal(r.status,200);
 }
 assert.deepEqual(requested,["/qr-code.js","/login","/dashboard","/platform-admin","/demo/"]);
 const missing=await worker.fetch(new Request("https://example.test/commercial-demo-photos/dish-1.jpg"),env);
 assert.equal(missing.status,404);assert.equal(missing.headers.get("location"),null);
});

// The phone uses a 390px layout even when its on-page frame is much narrower.
test("embedded demo preserves the mobile layout viewport across frame sizes",()=>{
 const html=read("public/platform-info.html");
 const snippet=html.slice(html.indexOf("const DEMO_VIEWPORT_WIDTH="),html.indexOf("function fitDemoPhone()"));
 const fit=runInNewContext(snippet+";phonePreviewGeometry");
 for(const [width,height] of [[180,400],[220,460],[260,500],[296,560],[390,700]]){
  const g=fit(width,height);assert.equal(g.width,390);
  assert.ok(Math.abs(g.width*g.scale-width)<0.001);
  assert.ok(Math.abs(g.height*g.scale-height)<0.001);
 }
 assert.equal(fit(0,400),null);
 assert.match(html,/new ResizeObserver\(fitDemoPhone\)/);
 assert.match(html,/transform-origin:top left/);
 assert.match(html,/stopDemoResize\(\)/);
});

test("Turkish intro video and poster are local assets served by Worker with range headers preserved",async()=>{
 const html=read("public/platform-info.html");
 assert.match(html,/<section class="story-section intro-video"/);
 assert.match(html,/<video id="intro-video" controls playsinline preload="none" poster="\/intro-video-poster.jpg"/);
 assert.match(html,/<source src="\/intro-video.mp4" type="video\/mp4"/);
 assert.match(html,/Videoyu izle/);
 assert.doesNotMatch(html,/data-pending="tr-intro-video"/);
 const video=readFileSync(new URL("public/intro-video.mp4",root));
 const poster=readFileSync(new URL("public/intro-video-poster.jpg",root));
 assert.equal(video.subarray(4,8).toString(),"ftyp");
 assert.equal(poster[0],255);assert.equal(poster[1],216);
 const env={ASSETS:{fetch:async req=>{
  const path=new URL(req.url).pathname;
  if(path==="/intro-video-poster.jpg")return new Response(req.method==="HEAD"?null:poster,{headers:{"content-type":"image/jpeg"}});
  assert.equal(path,"/intro-video.mp4");
  if(req.headers.get("range")==="bytes=0-31")return new Response(video.subarray(0,32),{status:206,headers:{"content-type":"video/mp4","content-range":"bytes 0-31/"+video.length,"accept-ranges":"bytes"}});
  return new Response(req.method==="HEAD"?null:video,{headers:{"content-type":"video/mp4","content-length":String(video.length)}});
 }}};
 const response=await worker.fetch(new Request("https://example.test/intro-video.mp4",{headers:{range:"bytes=0-31"}}),env);
 assert.equal(response.status,206);assert.equal(response.headers.get("content-range"),"bytes 0-31/"+video.length);
 assert.equal((await response.arrayBuffer()).byteLength,32);
 const head=await worker.fetch(new Request("https://example.test/intro-video.mp4",{method:"HEAD"}),env);
 assert.equal(head.status,200);assert.equal(head.headers.get("content-type"),"video/mp4");
 assert.equal((await head.arrayBuffer()).byteLength,0);
 const image=await worker.fetch(new Request("https://example.test/intro-video-poster.jpg"),env);assert.equal(image.status,200);
 assert.equal(image.headers.get("content-type"),"image/jpeg");
});

test("Turkish contact exposes only the approved Instagram handle",async()=>{
 const c=JSON.parse(read("wrangler.jsonc"));
 const r=await worker.fetch(new Request("https://example.test/api/platform/contact"),c.vars);
 assert.deepEqual(await r.json(),{whatsapp:null,instagram:"qr.menu.turkiye",demo_run:null});
});
