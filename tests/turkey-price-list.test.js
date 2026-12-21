import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import worker from "../src/index.js";
const html=readFileSync(new URL("../public/price-list.html",import.meta.url),"utf8");
test("printable price list serves Turkish same-origin static document without querying tenants",async()=>{
 const requested=[];
 const env={ASSETS:{fetch:async req=>{requested.push(new URL(req.url).pathname);return new Response(req.method==="HEAD"?null:html,{headers:{"content-type":"text/html;charset=utf-8"}})}}};
 const response=await worker.fetch(new Request("https://example.test/platform/price-list?slug=test-cafe"),env);
 assert.equal(response.status,200);assert.deepEqual(requested,["/price-list"]);
 assert.equal(response.headers.get("x-frame-options"),"DENY");
 assert.match(await response.text(),/<html lang="tr">/);
 const posted=await worker.fetch(new Request("https://example.test/platform/price-list",{method:"POST"}),env);
 assert.equal(posted.status,405);
});
test("price list reads public snapshot only, never owner draft, guards print and escapes restaurant data",()=>{
 assert.match(html,/fetch\("\/api\/public\/"\+encodeURIComponent\(slug\)\+"\/menu"/);
 assert.doesNotMatch(html,/innerHTML|\/api\/owner|\/api\/admin|https?:\/\//);
 assert.match(html,/print.disabled=false/);assert.match(html,/if\(missing\)/);assert.match(html,/if\(!count\)/);
 assert.match(html,/body:not\(\[data-ready="true"\]\)/);
 assert.match(html,/textContent/);
 const dashboard=readFileSync(new URL("../public/dashboard.html",import.meta.url),"utf8");
 assert.match(dashboard,/\/platform\/price-list\?slug="\+encodeURIComponent\(current\)/);
});
