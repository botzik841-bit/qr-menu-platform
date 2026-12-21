// Local-only Turkish UI regression audit. No network, no Cloudflare account.
import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {createServer} from "node:http";
import {readFile,mkdir} from "node:fs/promises";
import {join,extname} from "node:path";
import {chromium} from "playwright";
import worker from "../../src/index.js";
import {commercialDemo} from "../../src/commercial-demo.js";
import {sqliteTestProxy} from "../sqlite-d1-test-adapter.mjs";
const themes=["luxury","minimal","modern","warm","cartel","bistro"], widths=[320,375,390,430,1280];
// Generate ephemeral, local-only fixture credentials per run.
const fixturePassword=randomBytes(24).toString("hex");
const {env:local,dispose}=sqliteTestProxy();
const root=join(process.cwd(),"public");
const mime={".html":"text/html;charset=utf-8",".jpg":"image/jpeg",".png":"image/png",".webp":"image/webp",".svg":"image/svg+xml",".js":"text/javascript",".mp4":"video/mp4"};
const objects=new Map();
const env={...local,MEDIA:{async put(k,v){objects.set(k,new Uint8Array(v))},async get(k){return objects.has(k)?{body:objects.get(k)}:null},async delete(k){objects.delete(k)}},ANALYTICS_VIEW_LIMITER:{limit:async()=>({success:true})},ANALYTICS_ACTION_LIMITER:{limit:async()=>({success:true})},MARKET:"TR",ADMIN_TOKEN:randomBytes(32).toString("hex"),ADMIN_AUTH_RATE_LIMITER:{limit:async()=>({success:true})},ASSETS:{async fetch(req){
 let path=new URL(req.url).pathname;
 if(["/menu","/platform-info","/login","/dashboard","/platform-admin","/price-list"].includes(path))path+=".html";
 if(path==="/demo/")path="/demo/index.html";
 if(!/^\/[a-zA-Z0-9_./-]+$/.test(path)||path.includes(".."))return new Response("",{status:404});
 try{const data=await readFile(join(root,path));return new Response(req.method==="HEAD"?null:data,{headers:{"content-type":mime[extname(path)]||"application/octet-stream"}})}catch{return new Response("",{status:404});}
}}};
const server=createServer(async(req,res)=>{
 try{
  const chunks=[];for await(const c of req)chunks.push(c);
  const request=new Request("http://127.0.0.1:"+server.address().port+req.url,{method:req.method,headers:req.headers,...(chunks.length?{body:Buffer.concat(chunks)}:{})});
  const r=await worker.fetch(request,env);res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()));
 }catch(err){console.error(err);res.writeHead(500);res.end("test server error")}
});
await new Promise(r=>server.listen(0,"127.0.0.1",r));
const origin="http://127.0.0.1:"+server.address().port;
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:["--no-sandbox","--disable-dev-shm-usage"]});
const errors=[];
try{
 const context=await browser.newContext({viewport:{width:390,height:844},locale:"tr-TR",acceptDownloads:true});
 await context.route("**/*",r=>r.request().url().startsWith(origin+"/")?r.continue():r.abort());
 const page=await context.newPage();page.on("pageerror",e=>errors.push(e.message));
 await mkdir("artifacts/turkey-customer",{recursive:true});
 await page.goto(origin+"/platform-admin");
 assert.equal(await page.locator('#template option[value="bistro"]').count(),1);
 await page.locator("#token").fill(env.ADMIN_TOKEN);
 await page.locator("#name").fill("Sakarya Çınar");
 await page.locator("#slug").fill("sakarya-test");
 await page.locator("#email").fill("owner@example.test");
 await page.locator("#password").fill(fixturePassword);
 await page.locator("#planKey").selectOption("premium");
 await page.locator("#submit").click();
 await page.locator("#result").waitFor();
 await page.waitForFunction(()=>document.querySelector("#qr").naturalWidth>0);
 assert.equal(await page.locator("#menuLink").getAttribute("href"),origin+"/sakarya-test");
 await page.goto(origin+"/login");
 await page.locator("#email").fill("owner@example.test");await page.locator("#password").fill(fixturePassword);
 await page.locator("#form button").click();await page.waitForURL("**/dashboard");
 await page.locator(".section-nav").waitFor();await page.locator('[data-view="menu"]').click();
 await page.getByRole("button",{name:"＋ Kategori ekle"}).click();
 await page.getByLabel("Kategori adı").fill("Sıcak yemekler");
 await page.getByRole("button",{name:"＋ Ürün ekle"}).click();
 await page.getByLabel("Ürün",{exact:true}).fill("İçli köfte");await page.getByLabel("Fiyat",{exact:true}).fill("1.250,50 ₺");
 await page.getByLabel("Açıklama",{exact:true}).fill("Test açıklaması");
 await page.locator("#save-menu-button").click();
 await page.waitForFunction(()=>document.querySelector("#status")?.textContent.includes("Menü kaydedildi"));
 await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:"artifacts/turkey-customer/editor.png",fullPage:true});
 await page.locator(".dish-entry summary").first().click();
 await page.locator(".dish-entry input[type=file]").setInputFiles({name:"test.png",mimeType:"image/png",buffer:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR2sAAAAASUVORK5CYII=","base64")});
 await page.getByRole("button",{name:"Fotoğraf yükle",exact:true}).click();
 await page.waitForFunction(()=>document.querySelector("#status")?.textContent.includes("Fotoğraf yüklendi"));
 await page.locator('[data-view="appearance"]').click();
 await page.locator('[data-template-key="luxury"]').click();
 await page.getByRole("button",{name:"Tasarımı kaydet"}).click();
 await page.waitForFunction(()=>document.querySelector("#status")?.textContent.includes("Tasarım kaydedildi"));
 const guest=await context.newPage();guest.on("pageerror",e=>errors.push(e.message));
 await guest.goto(origin+"/sakarya-test");await guest.locator(".dish").first().waitFor();
 assert.match(await guest.locator(".dish").first().innerText(),/İçli köfte/);assert.equal(await guest.locator("html").getAttribute("data-template"),"luxury");await guest.locator(".dish-photo").first().evaluate(img=>img.decode());
 assert.match(await guest.locator(".price").first().innerText(),/^1\.250,5(?:0)? ₺$/);
 await guest.locator(".cart-stepper-plus").first().click();assert.match(await guest.locator("#cart-bar-total").innerText(),/^1\.250,5(?:0)? ₺$/);
 await guest.locator(".cart-stepper-plus").first().click();assert.match(await guest.locator("#cart-bar-total").innerText(),/^2\.501 ₺$/);
 await page.locator('[data-view="menu"]').click();
 await page.locator("#editor-tools summary").click();
 await page.getByLabel("Hesaplama yöntemi").selectOption("amount");
 await page.getByLabel("İşaretli değişim").fill("10");
 await page.getByRole("button",{name:"Fiyatları hesapla"}).click();
 await page.getByText("1.250,50 ₺ → 1261 ₺",{exact:true}).waitFor();
 await page.locator('[data-view="qr"]').click();await page.getByRole("button",{name:"QR indir (PNG)"}).waitFor();
 await page.waitForFunction(()=>!Array.from(document.querySelectorAll("button")).find(x=>x.textContent==="QR indir (PNG)").disabled);
 const [download]=await Promise.all([page.waitForEvent("download"),page.getByRole("button",{name:"QR indir (PNG)"}).click()]);
 await download.saveAs("artifacts/turkey-customer/menu-qr.png");
 const [card]=await Promise.all([page.waitForEvent("download"),page.getByRole("button",{name:"Masa kartını indir (PNG)"}).click()]);
 await card.saveAs("artifacts/turkey-customer/table-card.png");
 await page.screenshot({path:"artifacts/turkey-customer/qr-panel.png",fullPage:true});
 const [priceList]=await Promise.all([context.waitForEvent("page"),page.getByRole("link",{name:"Fiyat listesini aç / yazdır ↗"}).click()]);
 priceList.on("pageerror",e=>errors.push(e.message));
 await priceList.locator("body[data-ready=true]").waitFor();
 assert.equal(await priceList.locator("#restaurant").innerText(),"Sakarya Çınar");
 assert.match(await priceList.locator(".row").first().innerText(),/İçli köfte/);
 assert.match(await priceList.locator(".price").first().innerText(),/^1\.250,50 ₺$/);
 assert.equal(await priceList.locator("#print").isEnabled(),true);
 await priceList.emulateMedia({media:"print"});
 assert.equal(await priceList.locator(".toolbar").isVisible(),false);
 await priceList.pdf({path:"artifacts/turkey-customer/price-list.pdf",preferCSSPageSize:true});
 await priceList.emulateMedia({media:"screen"});
 for(const width of [320,375,390,430,1280]){
  await priceList.setViewportSize({width,height:844});
  assert.ok(await priceList.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"price list overflow "+width);
 }
 await priceList.screenshot({path:"artifacts/turkey-customer/price-list.png",fullPage:true});

 await page.locator('[data-view="stop"]').click();await page.getByRole("button",{name:"Stok dışına al: İçli köfte"}).click();
 await page.locator(".stop-save").click();await page.waitForFunction(()=>document.querySelector("#status")?.textContent.includes("Menü kaydedildi"));
 await guest.reload();await guest.waitForFunction(async()=>{const data=await fetch("/api/public/sakarya-test/menu").then(r=>r.json());return data.sections.flatMap(s=>s.items).length===0&&document.querySelectorAll(".dish").length===0;});
 await priceList.reload();await priceList.locator("#status[data-error]").waitFor();
 assert.equal(await priceList.locator(".row").count(),0);
 assert.equal(await priceList.locator("#print").isDisabled(),true);
 // Failure paths must not print blank/stale data.
 await priceList.goto(origin+"/platform/price-list?slug=unknown-tenant");
 await priceList.locator("#status[data-error]").waitFor();assert.equal(await priceList.locator("#print").isDisabled(),true);
 await priceList.close();

 await page.getByRole("button",{name:"Menüye geri al: İçli köfte"}).click();await page.locator(".stop-save").click();
 await page.waitForFunction(()=>document.querySelector("#status")?.textContent.includes("Menü kaydedildi"));
 await page.locator('[data-view="analytics"]').click();await page.locator(".analytics-summary").waitFor();
 await page.locator('[data-view="settings"]').click();await page.locator("#password-form").waitFor();
 await page.locator('[data-theme-choice="dark"]').click();assert.equal(await page.locator("html").getAttribute("data-theme"),"dark");
 for(const width of [320,375,390,430,1280]){
  await page.setViewportSize({width,height:844});
  for(const view of ["overview","menu","qr","appearance","analytics","stop","settings"]){
   await page.locator('[data-view="'+view+'"]').click();
   const layout=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth,overflow:[...document.querySelectorAll("body *")].filter(e=>e.getBoundingClientRect().right>innerWidth+1&&e.getBoundingClientRect().width>0).slice(0,8).map(e=>e.className)}));assert.ok(layout.scroll<=width,view+" overflow "+width+" "+JSON.stringify(layout));if(view==="menu")assert.ok(await page.locator("#save-menu-button").evaluate(e=>e.scrollWidth<=e.clientWidth&&e.getBoundingClientRect().width>100),"save button clipped "+width);
  }
 }
 await page.locator("#logout").click();await page.waitForURL("**/login");
 // A missing QR asset must not disable the rest of the cabinet.
 await page.route("**/qr-code.js",r=>r.abort());
 await page.locator("#email").fill("owner@example.test");await page.locator("#password").fill(fixturePassword);await page.locator("#form button").click();
 await page.waitForURL("**/dashboard");await page.locator('[data-view="menu"]').click();await page.getByRole("button",{name:"＋ Kategori ekle"}).waitFor();
 await page.locator('[data-view="qr"]').click();await page.getByText("QR kod oluşturulamadı. Sayfayı yenileyin.").waitFor();
 assert.equal(await page.getByRole("button",{name:"QR indir (PNG)"}).isDisabled(),true);
 assert.deepEqual(errors,[]);
 console.log("Passed admin UI, login, editor, guest menu, cart, QR downloads, stop-list, analytics, settings, 35 dashboard viewport checks, logout. QR target: "+origin+"/sakarya-test");
}finally{await browser.close();await new Promise(r=>server.close(r));await dispose();}
