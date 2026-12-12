import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import {readFileSync} from "node:fs";
const html=readFileSync(new URL("../public/menu.html",import.meta.url),"utf8");
test("commercial demonstrations are read-only and independent of tenant DB",async()=>{
 const env={ASSETS:{fetch:async req=>{assert.equal(new URL(req.url).pathname,"/menu");return new Response(html,{headers:{"content-type":"text/html"}});}}};
 for(const theme of ["luxury","minimal","modern","warm","cartel"]){
  const api=await worker.fetch(new Request("https://example.test/api/platform/demo/"+theme),env);
  assert.equal(api.status,200);const data=await api.json();
  assert.equal(data.restaurant.template_key,theme);assert.equal(data.restaurant.analytics_level,"off");assert.equal(data.restaurant.cart_enabled,true);
  const items=data.sections.flatMap(s=>s.items);assert.equal(items.length,6);assert.equal(new Set(items.map(i=>i[6])).size,6);assert.ok(items.every(i=>/^\/commercial-demo-photos\/dish-[1-6]\.jpg$/.test(i[5])));
  const page=await worker.fetch(new Request("https://example.test/platform/demo/"+theme),env);assert.equal(page.status,200);assert.equal(page.headers.get("x-frame-options"),"DENY");assert.ok((await page.text()).includes('window.__QR_MENU_DEMO_THEME__="'+theme+'"'));
 }
 const post=await worker.fetch(new Request("https://example.test/api/platform/demo/luxury",{method:"POST"}),env);assert.equal(post.status,405);
 const unknown=await worker.fetch(new Request("https://example.test/api/platform/demo/unknown"),env);assert.equal(unknown.status,404);
});
