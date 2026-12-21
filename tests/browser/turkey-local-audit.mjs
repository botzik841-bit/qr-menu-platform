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
const env={...local,MARKET:"TR",PUBLIC_INSTAGRAM:"qr.menu.turkiye",ADMIN_TOKEN:randomBytes(32).toString("hex"),ADMIN_AUTH_RATE_LIMITER:{limit:async()=>({success:true})},ASSETS:{async fetch(req){
 let path=new URL(req.url).pathname;
 if(["/menu","/platform-info","/login","/dashboard","/platform-admin","/price-list"].includes(path))path+=".html";
 if(path==="/demo/")path="/demo/index.html";
 if(!/^\/[a-zA-Z0-9_./-]+$/.test(path)||path.includes(".."))return new Response("",{status:404});
 try{const data=await readFile(join(root,path));return new Response(req.method==="HEAD"?null:data,{headers:{"content-type":mime[extname(path)]||"application/octet-stream"}})}catch{return new Response("",{status:404});}
}}};
const created=await worker.fetch(new Request("http://localhost/api/admin/onboard",{method:"POST",headers:{"authorization":"Bearer "+env.ADMIN_TOKEN,"content-type":"application/json"},body:JSON.stringify({slug:"turkey-test",name:"Test Restoranı",email:"owner@example.test",password:fixturePassword,offer_version:3,plan_key:"business"})}),env);
assert.equal(created.status,201);
const menu=await worker.fetch(new Request("http://localhost/api/admin/restaurants/turkey-test/menu",{method:"PUT",headers:{"authorization":"Bearer "+env.ADMIN_TOKEN,"content-type":"application/json"},body:JSON.stringify({sections:[{id:"food",title:"Yemekler",group:"kitchen",items:[["Izgara tavuk",200],["İçli köfte",150]]}]})}),env);
assert.equal(menu.status,200);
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
const errors=[];let count=0;
try{
 const context=await browser.newContext({viewport:{width:390,height:844},locale:"tr-TR",reducedMotion:"reduce"});
 await context.route("**/*",route=>route.request().url().startsWith(origin+"/")?route.continue():route.abort());
 const page=await context.newPage(); page.on("pageerror",e=>errors.push(e.message));
 await mkdir("artifacts/turkey-visual",{recursive:true});
 
 for(const theme of themes){
   for(const width of widths){
    await page.setViewportSize({width,height:844});
    await page.goto(origin+"/platform/demo/"+theme);
    await page.locator(".dish").first().waitFor();
    assert.equal(await page.locator(".dish").count(),6);
    assert.equal(await page.locator("html").getAttribute("lang"),"tr");
    assert.equal(await page.locator("html").getAttribute("data-template"),theme);
    assert.match(await page.locator(".price").first().innerText(),/₺/);
    assert.equal(await page.locator(".dish-photo").count(),6);
    await page.evaluate(()=>Promise.all([...document.images].map(x=>x.decode())));
    const variants=theme==="cartel"?3:2;
    for(let i=0;i<variants;i++){
      if(i)await page.locator("#theme-toggle").click();
      const mode=theme==="cartel"?await page.locator("html").getAttribute("data-cartel-theme"):await page.locator("html").getAttribute("data-theme");
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,theme+"/"+mode+"/"+width+" horizontal overflow");
      const allPrices=await page.locator(".price").all();
      for(const price of allPrices){
       const box=await price.boundingBox();assert.ok(box&&box.x>=0&&box.x+box.width<=width+1,theme+"/"+mode+"/"+width+" price clipped");
      }
      count++;
      if(width===390){
       await page.screenshot({path:"artifacts/turkey-visual/"+theme+"-"+mode+".png",fullPage:true,animations:"disabled"});

      }
    }
    await page.locator("#menu-search-input").fill("SOMON");
    assert.equal(await page.locator(".dish:visible").count(),1);
    await page.locator("#menu-search-input").fill("");
    await page.locator(".cart-stepper-plus").first().click();
    await page.locator(".cart-stepper-plus").first().click();
    assert.match(await page.locator("#cart-bar-total").innerText(),/780\s*₺/);
    await page.locator(".cart-stepper-minus").first().click();
    assert.match(await page.locator("#cart-bar-total").innerText(),/390\s*₺/);
    await page.locator(".dish h3").first().click();
    await page.locator("#dish-detail").waitFor();
    await page.locator(".detail-save").click();
    assert.equal(await page.locator(".detail-save").getAttribute("aria-pressed"),"true");
    await page.locator(".detail-close").click();
    await page.locator("#favorites-only").click();
    assert.equal(await page.locator(".dish:visible").count(),1);
    await page.locator("#favorites-only").click();
   }
 }
 for(const width of widths){
   await page.setViewportSize({width,height:844});
   await page.goto(origin+"/");await page.locator(".real-menu-image").waitFor();
   assert.equal(await page.locator("html").getAttribute("lang"),"tr");
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,"landing width "+width);
   assert.equal(await page.locator(".intro-video").isVisible(),true);
   const video=page.locator("#intro-video");
   assert.equal(await video.getAttribute("poster"),"/intro-video-poster.jpg");
   assert.equal(await video.locator("source").getAttribute("src"),"/intro-video.mp4");
   const videoBox=await video.boundingBox();assert.ok(videoBox&&videoBox.width<=width&&Math.abs(videoBox.width/videoBox.height-16/9)<0.05);
   if(width===390){await page.locator(".intro-video__play").click();await page.waitForFunction(()=>document.querySelector("#intro-video").currentTime>0,{},{timeout:15000});await video.evaluate(v=>v.pause());}
   await page.waitForFunction(()=>document.querySelector("#contact-note")?.textContent.includes("Instagram üzerinden"));
   assert.equal(await page.locator("#footer-instagram").getAttribute("href"),"https://instagram.com/qr.menu.turkiye");
   await page.frameLocator(".real-menu-image").locator(".dish").first().waitFor();
   for(const theme of themes){
    await page.locator('[data-hero-theme="'+theme+'"]').click();
    const embedded=page.frameLocator(".real-menu-image");
    await embedded.locator(".dish").first().waitFor();
    assert.equal(await embedded.locator("html").evaluate(()=>innerWidth),390,"embedded viewport: "+theme+" at "+width);
    assert.equal(await embedded.locator("html").evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,"embedded menu overflow: "+theme+" at "+width);
    const geometry=await page.locator(".real-menu-image").evaluate(frame=>({w:frame.getBoundingClientRect().width,available:frame.parentElement.clientWidth}));
    assert.ok(Math.abs(geometry.w-geometry.available)<2,"scaled frame fits");
   }
   await page.locator("[data-tour=edit]").click();await page.locator("#tour-price").waitFor();
   await page.locator("#tour-price").fill("123");await page.locator(".demo-action").click();
   assert.match(await page.locator(".mini-price").first().innerText(),/123\s*₺/);
   await page.locator("[data-tour=analytics]").click();await page.locator(".analytics-chart").waitFor();
   if(width===390)await page.screenshot({path:"artifacts/turkey-visual/landing-390.png",fullPage:true});
 }
 await page.setViewportSize({width:390,height:844});await page.goto(origin+"/login");
 await page.locator("#email").fill("owner@example.test");await page.locator("#password").fill(fixturePassword);await page.locator("button[type=submit],#form button").click();
 await page.waitForURL("**/dashboard");await page.locator(".section-nav").waitFor();
 assert.equal(await page.locator("html").getAttribute("lang"),"tr");
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,"dashboard overflow");
 await page.screenshot({path:"artifacts/turkey-visual/dashboard-390.png",fullPage:true});
 assert.deepEqual(errors,[]);
 console.log("Passed "+count+" theme/viewport cases, 5 landing viewports, search, cart, favorites, demo edits/analytics and real local login/dashboard. QR bundle not exercised.");
}finally{await browser.close();await new Promise(r=>server.close(r));await dispose();}
