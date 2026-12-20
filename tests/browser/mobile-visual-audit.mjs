// Legacy visual reference; run turkey-local-audit.mjs for Turkey.
// Browser-level audit for all 11 public-menu skins; runs against the real HTML/JS.
// Synthetic fixture data is local to this test, never inserted into customer menus.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";

const skins = [
  ["luxury", "light"], ["luxury", "dark"],
  ["minimal", "light"], ["minimal", "dark"],
  ["modern", "light"], ["modern", "dark"],
  ["warm", "light"], ["warm", "dark"],
  ["bistro", "light"], ["bistro", "dark"],
  ["cartel", "klen"], ["cartel", "grafit"], ["cartel", "svet"]
];
const widths = [320, 375, 390, 430, 1280];
const out = join(process.cwd(), "artifacts", "mobile-templates");
const html = await readFile(join(process.cwd(), "public", "menu.html"));
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="180" height="180" viewBox="0 0 180 180"><rect width="180" height="180" fill="#b99a74"/><circle cx="90" cy="90" r="64" fill="#faf1df"/><circle cx="90" cy="90" r="40" fill="#668252"/><circle cx="105" cy="72" r="22" fill="#c95630"/></svg>';
const slugFor = (template, theme) => "visual-" + template + "-" + theme;
const fixtures = new Map(skins.map(([template, theme]) => [slugFor(template, theme), {template, theme}]));
const dish = (name, price, id, tag, description, weight) => [
  name, price, tag, description, weight, "/test-photo/" + id + ".svg", id, true
];
const items = [
  dish("Брускетта с томатами", 390, "dish-1", "Популярное", "Хрустящий хлеб, спелые томаты, базилик и оливковое масло", "180 г"),
  dish("Буррата", 650, "dish-2", "Новинка", "Нежная буррата, томаты черри и соус песто", "210 г"),
  dish("Очень длинное название блюда с помидорами и моцареллой для проверки узкого экрана", 1190, "dish-3", "Острое", "Длинное описание для проверки переноса строк без горизонтальной прокрутки", "350 г"),
  dish("Салат", 290, "dish-4", "", "Сезонные овощи", "190 г")
];
const jsonFor = (slug) => {
  const theme = fixtures.get(slug);
  if (slug === "visual-empty") return {restaurant:{name:"Пустое меню",template_key:"minimal",currency:"₽",cart_enabled:true},sections:[]};
  if (slug === "visual-no-cart") return {restaurant:{name:"Меню без корзины",template_key:"minimal",currency:"₽",cart_enabled:false},sections:[{title:"Закуски",items:items.slice(0,2)}]};
  if (!theme) return null;
  return {
    restaurant:{name:"Демо — " + theme.template,template_key:theme.template,currency:"₽",cart_enabled:true},
    sections:[{title:"Закуски",items:items.slice(0,2)},{title:"Основные блюда",items:items.slice(2)},{title:"Напитки",items:[dish("Чай",150,"dish-5","","Чёрный чай","250 мл")]}]
  };
};
const dashboard = await readFile(join(process.cwd(),"public","dashboard.html"),"utf8");
const adminHtml=await readFile(join(process.cwd(),"public","platform-admin.html"),"utf8");
const qrBundle=await readFile(join(process.cwd(),"public","qr-code.js"));
const commercialHtml=await readFile(join(process.cwd(),"public","platform-info.html"),"utf8");
const heroBackground=await readFile(join(process.cwd(),"public","restaurant-hero.webp"));
let publishedTemplate="minimal";
let fixtureBrand={subtitle:null,accent:null,logo:null},brandWrites=0;
let fixturePlan="premium",planWrites=0;
let billingWrites=0,fixturePayments=[];
const fixtureBilling=()=>({slug:"owner-demo",name:"Демо владельца",plan_key:fixturePlan,is_active:true,legacy_locked:false,created_at:"2026-12-11",today:"2026-12-12",service_until:fixturePayments[0]?.service_until||null,connection_rub:{start:4900,business:7900,premium:11900}[fixturePlan],monthly_rub:{start:490,business:690,premium:990}[fixturePlan],billing_status:fixturePayments.length?"paid":"untracked",payments:fixturePayments});
let writes=0;const uploadedPhotos=[];
const recordedEvents=[];
let analyticsFixtureLevel="advanced";
let fixtureMenuVersion=7,menuWriteAttempts=[];
const ownerFixture=()=>({version:fixtureMenuVersion,restaurant:{id:"owner-demo",name:"Демо владельца",currency:"₽",template_key:publishedTemplate,plan_key:fixturePlan,cart_enabled:fixturePlan!=="start",analytics_level:analyticsFixtureLevel,...(fixturePlan==="premium"?{branding:fixtureBrand}:{})},sections:[{id:"food",title:"Закуски",group:"kitchen",visible:true,items:items.slice(0,2)}]});
import {commercialDemo,commercialPhotos} from "../../src/commercial-demo.js";
const demoImages=new Map(await Promise.all(commercialPhotos.map(async(_,i)=>{
  const file="dish-"+(i+1)+".jpg";
  return ["/commercial-demo-photos/"+file,await readFile(join(process.cwd(),"public","commercial-demo-photos",file))];
})));
const previewImages=new Map(await Promise.all(["luxury","minimal","modern","warm","cartel","bistro"].map(async theme=>["/commercial-preview/"+theme+".png",await readFile(join(process.cwd(),"public","commercial-preview",theme+".png"))])));
const server = createServer((req,res)=>{
  const url = new URL(req.url, "http://localhost");
  const path = decodeURIComponent(url.pathname);
  if(path==="/restaurant-hero.webp"){res.writeHead(200,{"content-type":"image/webp"});res.end(heroBackground);return}
  if(previewImages.has(path)){res.writeHead(200,{"content-type":"image/png"});res.end(previewImages.get(path));return}
  if(demoImages.has(path)){res.writeHead(200,{"content-type":"image/jpeg"});res.end(demoImages.get(path));return}
  if(path.startsWith("/api/platform/demo/")){
    const demo=commercialDemo(path.split("/").at(-1));
    res.writeHead(demo?200:404,{"content-type":"application/json"});res.end(JSON.stringify(demo));return;
  }
  if((path.startsWith("/platform/demo/")||path.startsWith("/platform/embed/"))&&commercialDemo(path.split("/").at(-1))){
    const theme=path.split("/").at(-1);
    res.writeHead(200,{"content-type":"text/html;charset=utf-8"});
    res.end(html.toString().replace("<script>","<script>window.__QR_MENU_DEMO_THEME__="+JSON.stringify(theme)+";"));return;
  }
  if(path==="/dashboard"){res.writeHead(200,{"content-type":"text/html;charset=utf-8"});res.end(dashboard);}
  else if(path==="/platform/info"){res.writeHead(200,{"content-type":"text/html;charset=utf-8"});res.end(commercialHtml);}
  else if(path==="/platform-admin"){res.writeHead(200,{"content-type":"text/html;charset=utf-8"});res.end(adminHtml);}
  else if(path==="/api/admin/restaurants"){
    const data=fixtureBilling(),q=url.searchParams.get("q")||"",filter=url.searchParams.get("status")||"all";
    const matches=data.slug.includes(q)&&(filter==="all"||filter===data.billing_status);
    res.writeHead(200,{"content-type":"application/json"});res.end(JSON.stringify({today:data.today,summary:{restaurants:1,active:1,overdue:0,received_rub:fixturePayments.reduce((n,p)=>n+p.amount_rub,0),monthly_expected_rub:fixturePayments.length?data.monthly_rub:0},restaurants:matches?[data]:[],next_cursor:null}));
  }
  else if(path==="/api/admin/restaurants/owner-demo/billing"){
    const respond=()=>{res.writeHead(200,{"content-type":"application/json"});res.end(JSON.stringify(fixtureBilling()));};
    if(req.method==="GET")respond();
    else{let body="";req.on("data",chunk=>body+=chunk);req.on("end",()=>{
      const payment=JSON.parse(body);
      if(!fixturePayments.some(p=>p.id===payment.id)){
        const data=fixtureBilling();
        fixturePayments.unshift({id:payment.id,kind:payment.kind,plan_key:data.plan_key,amount_rub:payment.expected_amount_rub,paid_on:data.today,service_from:data.service_until||data.today,service_until:payment.kind==="connection"?"2027-01-12":"2027-02-12"});
        billingWrites++;
      }respond();
    });}
  }
  else if(path==="/api/admin/restaurants/owner-demo/plan"){
    const respond=()=>{res.writeHead(200,{"content-type":"application/json"});res.end(JSON.stringify({ok:true,restaurant:"owner-demo",plan_key:fixturePlan,cart_enabled:fixturePlan!=="start",analytics_level:analyticsFixtureLevel,legacy_locked:false}));};
    if(req.method==="GET")respond();
    else{let body="";req.on("data",chunk=>body+=chunk);req.on("end",()=>{fixturePlan=JSON.parse(body).plan_key;analyticsFixtureLevel={start:"off",business:"basic",premium:"advanced"}[fixturePlan];planWrites++;respond();});}
  }
  else if(path==="/qr-code.js"){res.writeHead(200,{"content-type":"application/javascript"});res.end(qrBundle);}
  else if(path==="/api/owner"){res.writeHead(200,{"content-type":"application/json"});res.end(JSON.stringify({restaurants:[{slug:"owner-demo",name:"Демо владельца"}]}));}
  else if(path==="/api/owner/owner-demo/menu"&&req.method==="PUT"){
    let body="";req.on("data",chunk=>body+=chunk);req.on("end",()=>{menuWriteAttempts.push(JSON.parse(body));res.writeHead(409,{"content-type":"application/json"});res.end(JSON.stringify({error:"menu_revision_conflict"}));});
  }
  else if(path==="/api/owner/owner-demo/media"&&req.method==="POST"){
    const chunks=[];req.on("data",chunk=>chunks.push(chunk));req.on("end",async()=>{
      try{
        const data=await new Response(Buffer.concat(chunks),{headers:{"content-type":req.headers["content-type"]}}).formData();
        const expectedVersion=data.get("expected_version");
        if(expectedVersion!==String(fixtureMenuVersion)){
          res.writeHead(409,{"content-type":"application/json"});res.end(JSON.stringify({error:"menu_revision_conflict"}));return;
        }
        const file=data.get("file");uploadedPhotos.push({dish:data.get("dish_id"),expectedVersion:Number(expectedVersion),type:file.type,size:file.size,data:Buffer.from(await file.arrayBuffer())});
        fixtureMenuVersion++;
        res.writeHead(201,{"content-type":"application/json"});res.end(JSON.stringify({ok:true,image_url:"/test-upload-photo",version:fixtureMenuVersion}));
      }catch{res.writeHead(422,{"content-type":"application/json"});res.end(JSON.stringify({error:"invalid_test_upload"}));}
    });
  }
  else if(path==="/test-upload-photo"){res.writeHead(200,{"content-type":uploadedPhotos.at(-1)?.type||"image/png"});res.end(req.method==="HEAD"?undefined:uploadedPhotos.at(-1)?.data);}
  else if(path==="/api/owner/owner-demo"){res.writeHead(200,{"content-type":"application/json"});res.end(JSON.stringify({menu:ownerFixture()}));}
  else if(path==="/api/public/owner-demo/analytics"&&req.method==="POST"){
    let body="";req.on("data",chunk=>body+=chunk);req.on("end",()=>{recordedEvents.push(JSON.parse(body));res.writeHead(204);res.end();});
  }
  else if(path==="/api/owner/owner-demo/analytics"){
    const days=Number(url.searchParams.get("days")||7);
    const total=recordedEvents.filter(e=>e.kind==="view").length;
    const data={level:analyticsFixtureLevel,days,timezone:"Europe/Istanbul",total,daily:[{day:"2026-12-11",count:total}],hourly:[{hour:19,count:total}]};
    if(analyticsFixtureLevel==="advanced"){data.previous_total=0;data.categories=[{id:"food",name:"Закуски",count:recordedEvents.filter(e=>e.kind==="category").length}];data.cart_additions=[{id:"dish-1",name:"Брускетта с томатами",count:recordedEvents.filter(e=>e.kind==="cart_add").length}];}
    res.writeHead(200,{"content-type":"application/json"});res.end(JSON.stringify(analyticsFixtureLevel==="off"?{level:"off"}:data));
  }
  else if(path==="/api/owner/owner-demo/branding"&&req.method==="PUT"){
    let body="";req.on("data",chunk=>body+=chunk);req.on("end",()=>{fixtureBrand=JSON.parse(body);brandWrites++;res.writeHead(200,{"content-type":"application/json"});res.end(JSON.stringify({ok:true,branding:fixtureBrand}));});
  }
  else if(path==="/api/owner/owner-demo/template"&&req.method==="PUT"){
    let body="";req.on("data",chunk=>body+=chunk);req.on("end",()=>{
      const key=JSON.parse(body).template_key;
      publishedTemplate=key;writes++;
      res.writeHead(200,{"content-type":"application/json"});res.end(JSON.stringify({ok:true,template_key:key,public_url:"/owner-demo"}));
    });
  }
  else if(path==="/api/owner/owner-demo/preview"){
    const key=url.searchParams.get("template");
    res.writeHead(200,{"content-type":"text/html;charset=utf-8"});
    res.end(html.toString().replace("</head>","<script>window.__QR_MENU_SLUG__='owner-demo';window.__QR_MENU_PREVIEW_TEMPLATE__="+JSON.stringify(key)+";</script></head>"));
  }
  else if(path==="/api/public/owner-demo/menu"){res.writeHead(200,{"content-type":"application/json"});res.end(JSON.stringify(ownerFixture()));}
  else if(path==="/owner-demo"){res.writeHead(200,{"content-type":"text/html;charset=utf-8"});res.end(html);}
  else if (path.startsWith("/api/public/") && path.endsWith("/menu")) {
    const slug = path.slice("/api/public/".length,-"/menu".length);
    const data = jsonFor(slug);
    res.writeHead(data ? 200 : 404, {"content-type":"application/json;charset=utf-8"});
    res.end(JSON.stringify(data || {error:"Not found"}));
  } else if (path.startsWith("/test-photo/")) {
    res.writeHead(200, {"content-type":"image/svg+xml"});res.end(svg);
  } else if (jsonFor(path.slice(1))) {
    res.writeHead(200, {"content-type":"text/html;charset=utf-8"});res.end(html);
  } else {
    res.writeHead(404);res.end("Not found");
  }
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
const origin = "http://127.0.0.1:" + server.address().port;
await mkdir(out,{recursive:true});
let browser;
const failures = [];
let captures = 0;
const check = (condition, message) => assert.ok(condition, message);
const integerPrice = text => Number(String(text).replace(/[^0-9]/g,""));

try {
  browser = await chromium.launch({headless:true,args:["--no-sandbox"]});
  for (const [template,variant] of skins) {
    for (const width of widths) {
      const id = template + "-" + variant + "-" + width;
      const slug = slugFor(template,variant);
      const page = await browser.newPage({viewport:{width,height:width<700?844:900},deviceScaleFactor:1,reducedMotion:"reduce"});
      const errors = [];
      page.on("pageerror",error=>errors.push(error.message));
      await page.route("**/*",route=>route.request().url().startsWith(origin) ? route.continue() : route.abort());
      try {
        await page.goto(origin + "/" + slug,{waitUntil:"domcontentloaded"});
        await page.evaluate(({template,variant,slug})=>{
          localStorage.setItem("qr-menu-public-theme",variant==="dark"||variant==="grafit"||variant==="klen"?"dark":"light");
          if (template==="cartel") localStorage.setItem("qr-menu-cartel-theme:"+slug,variant);
        },{template,variant,slug});
        await page.reload({waitUntil:"domcontentloaded"});
        await page.locator(".dish").first().waitFor({timeout:10000});
        check(await page.locator(".dish").count()===5,id+": five dishes should render");
        check(await page.locator("html").getAttribute("data-template")===template,id+": wrong template");
        if (template==="cartel") check(await page.locator("html").getAttribute("data-cartel-theme")===variant,id+": wrong Cartel theme");
        else check(await page.locator("html").getAttribute("data-theme")===variant,id+": wrong light/dark theme");
        const metrics = await page.evaluate(()=>{
          const dishes=[...document.querySelectorAll(".dish")];
          const overflow=Math.max(document.documentElement.scrollWidth,document.body.scrollWidth)-innerWidth;
          const outside = dishes.flatMap(card=>{
            const bounds=card.getBoundingClientRect();
            return [...card.querySelectorAll(".dish-title-row>.price,.dish-title-row>.cart-stepper")]
              .filter(element=>{const r=element.getBoundingClientRect();return r.right>bounds.right+3||r.left<bounds.left-3;})
              .map(element=>element.className);
          });
          const toggle=document.getElementById("theme-toggle").getBoundingClientRect();
          return {overflow,outside,toggleWidth:toggle.width,toggleHeight:toggle.height,
            priceColor:getComputedStyle(document.querySelector(".dish .price")).color,
            eyebrowColor:getComputedStyle(document.querySelector(".head .eyebrow")).color};
        });
        check(metrics.overflow<=2,id+": horizontal overflow "+metrics.overflow+"px");
        check(metrics.outside.length===0,id+": price or stepper outside card: "+metrics.outside.join(","));
        if (width<=700) check(metrics.toggleWidth>=43&&metrics.toggleHeight>=43,id+": theme toggle too small");
        if (template==="luxury"&&variant==="light") check(metrics.priceColor==="rgb(101, 73, 30)",id+": Luxury light price contrast");
        if (template==="warm") check(metrics.eyebrowColor==="rgb(255, 253, 243)",id+": Warm header contrast");
        if (template==="minimal"&&variant==="light") check(metrics.eyebrowColor==="rgb(89, 99, 93)",id+": Minimal header contrast");
        if(template==="bistro")check(await page.locator("#content>section").first().evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(" ").length===2),id+": Bistro uses two columns");
        if(template==="bistro"&&variant==="light")check(await page.locator(".head h1").evaluate(el=>getComputedStyle(el).color)==="rgb(52, 36, 29)",id+": Bistro light heading contrast");
        if (template==="warm") {
          check(await page.locator("#categories").evaluate(el=>getComputedStyle(el).backgroundColor==="rgba(0, 0, 0, 0)"),id+": Warm category background at page top");
        }
        if (width<=700) {
          const glyph=await page.locator("#theme-toggle").evaluate(el=>{const s=getComputedStyle(el,"::before");return {content:s.content,mask:s.maskImage||s.webkitMaskImage};});
          check(glyph.content==='""'&&glyph.mask.includes("data:image/svg+xml"),id+": monochrome theme glyph");
        }

        await page.screenshot({path:join(out,id+".png"),fullPage:true,animations:"disabled"}); captures++;

        const detail=page.locator("#dish-detail");
        await page.locator(".dish-open").first().click();
        check(await detail.isVisible()&&await detail.locator("h2").innerText()==="Брускетта с томатами",id+": dish details");
        check((await detail.innerText()).includes("180 г")&&(await detail.innerText()).includes("базилик"),id+": dish information");
        check(await detail.evaluate(d=>d.scrollWidth<=d.clientWidth+1),id+": detail fits");
        if(width===390){
          await detail.locator(".detail-save").click();
          check(await detail.locator(".detail-save").getAttribute("aria-pressed")==="true",id+": saved");
          const more=detail.locator(".detail-quantity button").last(),less=detail.locator(".detail-quantity button").first();
          await more.click();await more.click();
          check(integerPrice(await detail.locator("strong").textContent())===780&&integerPrice(await page.locator("#cart-bar-total").textContent())===780,id+": synchronized subtotal");
          await less.click();await less.click();
          check(await less.isDisabled(),id+": zero lower bound");
          await page.screenshot({path:join(out,id+"-detail.png"),animations:"disabled"});captures++;
        }
        await page.keyboard.press("Escape");
        check(!await detail.isVisible()&&await page.locator(".dish-open").first().evaluate(el=>document.activeElement===el),id+": restore focus");
        if (width===390) {
          await page.reload({waitUntil:"domcontentloaded"});
          const favorites=page.locator("#favorites-only");
          await favorites.click();
          check(await page.locator(".dish:visible").count()===1,id+": favorites persist");
          await page.locator("#menu-search-input").fill("Буррата");
          check(await page.locator(".dish:visible").count()===0,id+": combined filters");
          await page.locator("#menu-search-clear").click();
          await page.locator(".dish-open").first().click();
          await detail.locator(".detail-save").click();
          await detail.locator(".detail-close").click();
          await page.locator("#menu-search-empty").waitFor({timeout:3000});
          check((await page.locator("#menu-search-empty").innerText()).includes("избранное"),id+": empty favorites");
          await favorites.click();
          check(await page.locator(".dish:visible").count()===5,id+": exit favorites");
          const plus=page.locator(".cart-stepper-plus");
          check(await page.locator("#cart-bar").isHidden(),id+": cart bar should start hidden");
          await plus.nth(0).click();
          check((await page.locator(".cart-stepper-value").first().textContent()).trim()==="1",id+": first plus");
          await plus.nth(1).click();
          check(integerPrice(await page.locator("#cart-bar-total").textContent())===1040,id+": 390 + 650 total");
          await page.reload({waitUntil:"domcontentloaded"});
          await page.locator(".cart-stepper-value").first().waitFor({state:"visible"});
          check(integerPrice(await page.locator("#cart-bar-total").textContent())===1040,id+": cart persistence");
          await page.locator(".dish").last().scrollIntoViewIfNeeded();
          await page.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));
          await page.waitForTimeout(300);
          const bottom = await page.evaluate(()=>{
            const card=[...document.querySelectorAll(".dish")].at(-1).getBoundingClientRect();
            const bar=document.querySelector("#cart-bar").getBoundingClientRect();
            return {cardBottom:card.bottom,barTop:bar.top};
          });
          check(bottom.cardBottom<=bottom.barTop-4,id+": cart obscures final dish");
          await page.locator("#cart-bar").click();
          check(await page.locator("#cart-shade").getAttribute("aria-hidden")==="false",id+": cart dialog not open");
          check(integerPrice(await page.locator("#cart-grand-total").textContent())===1040,id+": dialog total");
          const contrast = await page.evaluate(()=>{
            const panel=document.querySelector(".cart-panel");
            const parse=value=>{const numbers=value.match(/[\d.]+/g)?.map(Number);return numbers?.length>=3?numbers:null;};
            const luminance=rgb=>rgb.slice(0,3).map(v=>{const x=v/255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;}).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0);
            const ratio=(a,b)=>{const x=luminance(a),y=luminance(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);};
            const background=el=>{for(let p=el;p;p=p.parentElement){const rgb=parse(getComputedStyle(p).backgroundColor);if(rgb&&(rgb[3]===undefined||rgb[3]>=.99))return rgb;if(p===panel)break;}return null;};
            return [".cart-panel-head h2",".cart-line-name",".cart-line-price",".cart-qty output",".cart-qty button",".cart-close",".cart-clear",".cart-total-row span","#cart-grand-total"].map(selector=>{
              const el=panel.querySelector(selector);const fg=parse(getComputedStyle(el).color),bg=background(el);
              return {selector,ratio:fg&&bg?ratio(fg,bg):0};
            });
          });
          for(const entry of contrast) check(entry.ratio>=4.5,id+": cart text contrast "+entry.selector+" "+entry.ratio.toFixed(2));

          await page.screenshot({path:join(out,id+"-cart.png"),animations:"disabled"});captures++;
          await page.locator("#cart-close").click();
          await page.locator(".cart-stepper-minus").nth(0).click();
          check(integerPrice(await page.locator("#cart-bar-total").textContent())===650,id+": minus total");
          await page.locator(".cart-stepper-minus").nth(1).click();
          check(await page.locator("#cart-bar").isHidden(),id+": empty cart bar should hide");
          if(template==="cartel"&&variant==="svet") {
            await plus.nth(0).click();
            const color=await page.locator(".cart-stepper-value").first().evaluate(el=>getComputedStyle(el).color);
            check(color==="rgb(30, 26, 21)",id+": Cartel light stepper contrast");
          }
          await page.locator("#theme-toggle").click();
          const next=template==="cartel"?({klen:"grafit",grafit:"svet",svet:"klen"})[variant]:variant==="light"?"dark":"light";
          const dataAttr=template==="cartel"?"data-cartel-theme":"data-theme";
          check(await page.locator("html").getAttribute(dataAttr)===next,id+": theme switch");
          await page.reload({waitUntil:"domcontentloaded"});
          await page.locator(".dish").first().waitFor({timeout:10000});
          check(await page.locator("html").getAttribute(dataAttr)===next,id+": theme persistence");
          const search=page.locator("#menu-search-input");
          await search.fill("несуществующее");
          check(await page.locator("#menu-search-empty").isVisible(),id+": search empty state");
          await page.locator("#menu-search-clear").click();
          check(await page.locator(".dish").count()===5,id+": search reset");
        }
        check(errors.length===0,id+": uncaught page errors: "+errors.join("; "));
        console.log("PASS",id);
      } catch(error) {
        failures.push(id+": "+error.message);
        console.error("FAIL",id,error.message);
      } finally {
        await page.close();
      }
    }
  }
  const misc=await browser.newPage();
  for(const slug of ["visual-empty","visual-no-cart"]) {
    await misc.goto(origin+"/"+slug,{waitUntil:"domcontentloaded"});
    if(slug==="visual-empty") check((await misc.locator("#content").textContent()).includes("Меню пока пустое"),"empty menu state");
    else check(await misc.locator(".cart-stepper").count()===0&&await misc.locator("#cart-bar").isHidden(),"disabled calculator");
  }
  await misc.locator(".dish-open").first().click();
  check(await misc.locator("#dish-detail").isVisible()&&await misc.locator(".detail-quantity").count()===0,"read-only details without calculator");
  await misc.locator(".detail-close").click();
  await misc.close();
  const owner=await browser.newPage({viewport:{width:390,height:844}});
  await owner.route("**/*",route=>route.request().url().startsWith(origin)?route.continue():route.abort());
  await owner.goto(origin+"/dashboard",{waitUntil:"domcontentloaded"});
  await owner.locator(".overview-metric").first().waitFor();
  check(await owner.locator(".section-nav button").count()===7,"all seven owner sections visible");
  check(await owner.locator("#workspace-name").textContent()==="Демо владельца","workspace title matches current restaurant");
  check(await owner.locator("#restaurant-switch").inputValue()==="owner-demo","restaurant selector matches current tenant");
  check(await owner.locator("#workspace-public").getAttribute("href")==="/owner-demo","public menu link unchanged");
  for(const width of [320,375,390,430,768,1024,1280]){
    await owner.setViewportSize({width,height:844});
    for(const theme of ["light","dark"]){
      await owner.evaluate(theme=>{localStorage.setItem("qr-menu-dashboard-theme",theme)},theme);
      await owner.reload();
      await owner.locator(".overview-metric").first().waitFor();
      check(await owner.locator("html").getAttribute("data-theme")===theme,"workspace persists "+theme);
      check(await owner.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),"workspace page fits "+width+" "+theme);
      check(await owner.locator(".section-nav").evaluate(nav=>nav.scrollWidth<=nav.clientWidth),"all owner navigation fits "+width+" "+theme);
      check(await owner.locator(".section-nav button").evaluateAll(nodes=>nodes.every(n=>n.getBoundingClientRect().height>=42)),"owner navigation touch targets "+width+" "+theme);
      check(await owner.locator(".overview-metric").count()===3,"three live overview metrics");
      if([320,390,1280].includes(width)){await owner.screenshot({path:join(out,"owner-overview-"+width+"-"+theme+".png"),fullPage:true,animations:"disabled"});captures++;}
    }
  }
  await owner.setViewportSize({width:390,height:844});
  await owner.evaluate(()=>localStorage.setItem("qr-menu-dashboard-theme","light"));
  await owner.reload();
  await owner.locator(".overview-action").first().click();
  check(await owner.locator('[data-view="menu"]').getAttribute("aria-current")==="page","overview quick action navigates");
  check(await owner.locator(".category-card").first().isVisible(),"categories shown without expanding bulk tools");
  check(await owner.locator(".dish-entry[open]").count()===0,"dish edit forms collapsed by default");
  check(await owner.locator(".dish-row").first().isVisible(),"compact dish row visible");
  check(await owner.locator(".dish-row-price").first().textContent()==="390 ₽","compact dish price shown");
  check(await owner.locator("#restaurants").isHidden(),"one restaurant does not show redundant selector");
  await owner.locator(".dish-row").first().click();
  check(await owner.locator(".dish-entry[open] input").first().isVisible(),"dish row opens editable form");
  await owner.locator(".dish-row").first().click();
  check(await owner.locator(".dish-entry[open]").count()===0,"dish edit form can collapse");

  check(await owner.locator("#editor-tools").getAttribute("open")===null,"bulk tools initially collapsed");
  check(await owner.locator("#status").isHidden(),"empty status not obstructing workspace");
  await owner.screenshot({path:join(out,"owner-editor-390-light.png"),fullPage:true,animations:"disabled"});captures++;
  await owner.locator('[data-view="overview"]').click();
  console.log("PASS responsive owner workspace and navigation");

  await owner.locator('[data-view="appearance"]').click();
  check(await owner.locator(".template-choice").count()===6,"owner appearance lists six templates");
  await owner.locator('[data-template-key="warm"]').click();
  check(writes===0,"choosing a template must not publish");
  const previewLink=owner.locator(".template-preview");
  const [popup]=await Promise.all([owner.waitForEvent("popup"),previewLink.click()]);
  await popup.locator(".dish").first().waitFor();
  check(await popup.locator("html").getAttribute("data-template")==="warm","preview renders selected skin");
  check(await popup.locator(".preview-notice").isVisible(),"preview notice visible");
  check(publishedTemplate==="minimal"&&writes===0,"preview never publishes");
  await popup.locator(".cart-stepper-plus").first().click();
  check(await popup.evaluate(()=>localStorage.getItem("qr-menu-cart:owner-demo"))===null,"preview cart must not persist");
  await popup.close();
  check(recordedEvents.length===0,"owner preview must not produce analytics");
  await owner.getByRole("button",{name:"Сохранить оформление",exact:true}).click();
  await owner.waitForFunction(()=>document.querySelector(".template-current")?.textContent.includes("Warm"));
  check(publishedTemplate==="warm"&&writes===1,"owner explicitly publishes selected template");
  await owner.reload();
  await owner.locator('[data-template-key="warm"][aria-pressed="true"]').waitFor();
  check(await owner.getByRole("button",{name:"Сохранить оформление",exact:true}).isDisabled(),"published template remains selected after reload");
  await owner.screenshot({path:join(out,"owner-template-picker-390.png"),fullPage:true,animations:"disabled"});captures++;
  console.log("PASS owner template preview and publication");
  await owner.locator('[data-view="appearance"]').click();
  await owner.getByLabel("Подзаголовок меню",{exact:true}).fill("Сезонное меню");
  await owner.getByLabel("Использовать фирменный акцент",{exact:true}).check();
  await owner.locator('#brand-settings-panel input[type="color"]').fill("#123456");
  await owner.locator('#brand-settings-panel input[type="file"]').setInputFiles({name:"logo.png",mimeType:"image/png",buffer:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/pN8AAAAASUVORK5CYII=","base64")});
  await owner.locator(".brand-preview img:not([hidden])").waitFor();
  check(brandWrites===0,"brand draft not published automatically");
  check(await owner.locator("#save-menu-button").isDisabled(),"brand settings independent of menu changes");
  await owner.getByRole("button",{name:"Сохранить фирменное оформление",exact:true}).click();
  await owner.getByText("Фирменное оформление сохранено.",{exact:false}).waitFor();
  check(brandWrites===1&&fixtureBrand.subtitle==="Сезонное меню"&&fixtureBrand.accent==="#123456"&&fixtureBrand.logo.startsWith("data:image/png;base64,"),"brand save data");
  await owner.screenshot({path:join(out,"owner-branding-390.png"),fullPage:true,animations:"disabled"});captures++;
  console.log("PASS premium branding editor");
  const guest=await browser.newPage({viewport:{width:390,height:844}});
  await guest.route("**/*",route=>route.request().url().startsWith(origin)?route.continue():route.abort());
  await guest.goto(origin+"/owner-demo",{waitUntil:"domcontentloaded"});
  await guest.locator(".dish").first().waitFor();
  check(await guest.locator(".head .subtitle").textContent()==="Сезонное меню","public branded subtitle");
  await guest.locator(".brand-logo").waitFor();
  check(await guest.locator(".head").evaluate(el=>el.style.getPropertyValue("--brand-accent"))==="#123456","public decorative accent");
  await guest.locator("#categories a").first().click();
  await guest.locator(".cart-stepper-plus").first().click();
  await guest.waitForTimeout(400);
  check(recordedEvents.filter(e=>e.kind==="view").length===1,"one view per page opening");
  check(recordedEvents.some(e=>e.kind==="category"&&e.subject_id==="food"),"category click recorded");
  check(recordedEvents.some(e=>e.kind==="cart_add"&&e.subject_id==="dish-1"),"cart addition recorded");
  await guest.close();
  await owner.locator('[data-view="analytics"]').click();
  await owner.locator(".analytics-metric").first().waitFor();
  check(await owner.locator(".analytics-metric strong").first().textContent()==="1","analytics dashboard view count");
  check(await owner.getByText("Переходы к категориям",{exact:true}).isVisible(),"advanced category report");
  await owner.locator(".analytics-controls select").selectOption("30");
  await owner.getByText("Открытий меню за 30 дней",{exact:true}).waitFor();
  check(await owner.locator("#save-menu-button").isDisabled(),"analytics controls must not dirty menu");
  await owner.screenshot({path:join(out,"owner-analytics-390.png"),fullPage:true,animations:"disabled"});captures++;
  analyticsFixtureLevel="basic";
  await owner.getByRole("button",{name:"Обновить",exact:true}).click();
  await owner.getByText("Открытий меню за 30 дней",{exact:true}).waitFor();
  check(await owner.getByText("Переходы к категориям",{exact:true}).count()===0,"basic hides advanced analytics");
  analyticsFixtureLevel="off";
  await owner.getByRole("button",{name:"Обновить",exact:true}).click();
  await owner.getByText("Статистика пока не подключена.",{exact:false}).waitFor();
  check(await owner.locator(".analytics-controls").isHidden(),"off level shows no statistics");
  analyticsFixtureLevel="advanced";
  await owner.locator('[data-view="menu"]').click();
  await owner.locator('[data-view="analytics"]').click();
  await owner.getByText("Краткий отчёт",{exact:true}).waitFor();
  const reportDownload=owner.waitForEvent("download");
  await owner.getByRole("button",{name:"Скачать CSV",exact:true}).click();
  const reportFile=await reportDownload;
  check(reportFile.suggestedFilename()==="menu-report-30d.csv","report CSV filename");
  const reportText=await readFile(await reportFile.path(),"utf8");
  check(reportText.includes("Открытия (приблизительно)")&&reportText.includes("Закуски"),"CSV includes actual permitted analytics");
  await owner.locator('[data-view="stop"]').click();
  await owner.getByLabel("Показать блюда").selectOption("stopped");
  check(await owner.getByText("В стоп-листе пока нет блюд.",{exact:true}).isVisible(),"empty stop list filter");
  check(await owner.locator("#save-menu-button").isDisabled(),"filter does not dirty menu");
  await owner.getByLabel("Показать блюда").selectOption("all");
  await owner.getByLabel("Поиск в стоп-листе").fill("Брускетта");
  check(await owner.locator(".stop-row").count()===1,"stop list filters dishes");
  await owner.getByRole("button",{name:"В стоп-лист: Брускетта с томатами"}).click();
  check(await owner.getByRole("button",{name:"Вернуть в меню: Брускетта с томатами"}).count()===1,"dish marked unavailable in draft");
  await owner.getByLabel("Показать блюда").selectOption("stopped");
  check(await owner.locator(".stop-row").count()===1,"stopped filter shows unavailable dish");
  await owner.locator('[data-view="menu"]').click();
  await owner.locator('[data-view="stop"]').click();
  check(await owner.getByRole("button",{name:"Сохранить изменения",exact:true}).isEnabled(),"stop save remains enabled after switching sections");
  await owner.getByRole("button",{name:"Сохранить изменения",exact:true}).click();
  await owner.getByText("Меню уже изменено в другой вкладке",{exact:false}).waitFor();
  check(menuWriteAttempts.at(-1).sections[0].items[0][7]===false,"stop list uses revision-checked save");
  check(await owner.getByRole("button",{name:"Вернуть в меню: Брускетта с томатами"}).count()===1,"conflict retains draft");
  await owner.locator('[data-view="menu"]').click();
  owner.once("dialog",dialog=>dialog.accept());
  await owner.getByRole("button",{name:"Обновить меню",exact:true}).click();
  await owner.locator("#save-menu-button").waitFor();
  menuWriteAttempts.length=0;
  console.log("PASS public analytics collection and owner tier reports");
  analyticsFixtureLevel="advanced";
  const admin=await browser.newPage({viewport:{width:390,height:844}});
  await admin.route("**/*",route=>route.request().url().startsWith(origin)?route.continue():route.abort());
  await admin.goto(origin+"/platform-admin");
  await admin.locator("#token").fill("fixture-admin-token-not-a-real-secret-123456");
  await admin.locator("#slug").fill("owner-demo");
  check(await admin.locator("#savePlan").isDisabled(),"admin must first check current restaurant");
  await admin.locator("#loadPlan").click();
  await admin.waitForFunction(()=>document.querySelector("#planDetails").textContent.includes("PREMIUM"));
  check(await admin.locator("#planKey").inputValue()==="premium","loaded plan shown");
  await admin.locator("#planKey").selectOption("start");
  check(planWrites===0,"selecting a plan does not publish");
  admin.once("dialog",dialog=>dialog.accept());
  await admin.locator("#savePlan").click();
  await admin.waitForFunction(()=>document.querySelector("#planDetails").textContent.includes("START"));
  check(planWrites===1&&fixturePlan==="start","explicit plan update");
  check(await admin.locator("#token").inputValue()==="","admin token cleared after write");
  await admin.locator("#slug").fill("another-cafe");
  check(await admin.locator("#savePlan").isDisabled(),"changing restaurant invalidates checked state");
  await admin.screenshot({path:join(out,"admin-plan-390.png"),fullPage:true,animations:"disabled"});captures++;
  await admin.locator("#token").fill("fixture-admin-token-not-a-real-secret-123456");
  await admin.locator("#restaurant-search").fill("owner-demo");
  await admin.locator("#load-directory").click();
  await admin.locator(".restaurant-record").waitFor();
  check(await admin.locator(".restaurant-record").count()===1,"directory search result");
  await admin.getByRole("button",{name:"Управлять",exact:true}).click();
  await admin.getByRole("button",{name:"Подтвердить подключение",exact:false}).waitFor();
  check(billingWrites===0,"opening billing is read only");
  admin.once("dialog",dialog=>dialog.dismiss());
  await admin.getByRole("button",{name:"Подтвердить подключение",exact:false}).click();
  check(billingWrites===0,"cancelled confirmation does not record payment");
  admin.once("dialog",dialog=>dialog.accept());
  await admin.getByRole("button",{name:"Подтвердить подключение",exact:false}).click();
  await admin.locator(".payment-row").waitFor();
  check(billingWrites===1&&fixturePayments[0].amount_rub===4900,"confirmed START connection");
  check(await admin.locator("#token").inputValue()==="","payment clears token");
  await admin.locator("#token").fill("fixture-admin-token-not-a-real-secret-123456");
  await admin.getByRole("button",{name:"Подтвердить продление",exact:false}).waitFor();
  admin.once("dialog",dialog=>dialog.accept());
  await admin.getByRole("button",{name:"Подтвердить продление",exact:false}).click();
  await admin.waitForFunction(()=>document.querySelectorAll(".payment-row").length===2);
  check(billingWrites===2&&fixturePayments[0].amount_rub===490,"renewal records exact monthly amount");
  await admin.locator("#token").fill("fixture-admin-token-not-a-real-secret-123456");
  await admin.locator("#billing-filter").selectOption("paid");
  await admin.locator("#load-directory").click();
  await admin.waitForFunction(()=>Array.from(document.querySelectorAll("#billing-summary .billing-tile strong")).some(el=>Number(el.textContent.replace(/[^0-9]/g,""))===5390));
  check(billingWrites===2,"refreshing summary must not add payments");
  check(await admin.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),"billing admin mobile width");
  await admin.screenshot({path:join(out,"admin-billing-390.png"),fullPage:true,animations:"disabled"});captures++;
  console.log("PASS admin directory and confirmed payment workflow");
  await admin.close();
  await owner.reload();
  await owner.locator('[data-view="overview"]').click();
  await owner.locator(".owner-plan-title strong").waitFor();
  check(await owner.locator(".owner-plan-title strong").textContent()==="START","owner sees current plan");
  check((await owner.locator(".owner-plan-info").textContent()).includes("Калькулятор: выключен"),"owner sees disabled calculator");
  await owner.locator('[data-view="appearance"]').click();
  check(await owner.locator(".template-choice:not([disabled])").count()===6,"START retains all six templates");
  check(await owner.locator("#brand-settings-panel input").count()===0,"START cannot edit PREMIUM branding");
  await owner.locator('[data-view="overview"]').click();
  await owner.screenshot({path:join(out,"owner-plan-390.png"),fullPage:true,animations:"disabled"});captures++;
  console.log("PASS admin plan assignment and owner entitlement display");
  await owner.locator('[data-view="qr"]').click();
  const table=owner.locator(".qr-table-card");
  await owner.getByRole("button",{name:"Скачать табличку (PNG)",exact:true}).waitFor();
  await owner.waitForFunction(()=>document.querySelector(".qr-table-image")?.naturalWidth===900);
  check(await table.isVisible(),"table sign preview visible");
  const [qrDownload]=await Promise.all([owner.waitForEvent("download"),owner.getByRole("button",{name:"Скачать QR (PNG)",exact:true}).click()]);
  const rawQR=await readFile(await qrDownload.path());
  check(rawQR.readUInt32BE(16)===900&&rawQR.readUInt32BE(20)===900,"QR PNG dimensions");
  const [cardDownload]=await Promise.all([owner.waitForEvent("download"),owner.getByRole("button",{name:"Скачать табличку (PNG)",exact:true}).click()]);
  const rawCard=await readFile(await cardDownload.path());
  check(rawCard.readUInt32BE(16)===1240&&rawCard.readUInt32BE(20)===1748,"A6 card PNG dimensions");
  await owner.screenshot({path:join(out,"owner-qr-table-390.png"),fullPage:true,animations:"disabled"});captures++;
  await owner.emulateMedia({media:"print"});
  check(await table.isVisible()&&await owner.locator("body>header").isHidden(),"print isolates card");
  await owner.pdf({path:join(out,"owner-qr-table-a6.pdf"),preferCSSPageSize:true,printBackground:true});
  await owner.emulateMedia({media:"screen"});
  console.log("PASS local QR and printable A6 exports");
  await owner.locator('[data-view="menu"]').click();
  await owner.locator("#editor-tools > summary").click();
  await owner.locator('#bulk-photo-panel input[type="file"]').setInputFiles({name:"Буррата.png",mimeType:"image/png",buffer:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/pN8AAAAASUVORK5CYII=","base64")});
  await owner.locator(".bulk-thumb:not([hidden])").waitFor();
  check(await owner.locator("#bulk-photo-panel select").inputValue()==="dish-2","filename match and thumbnail");
  check(await owner.locator("#save-menu-button").isDisabled(),"choosing photo does not dirty menu");
  console.log("PASS bulk photo thumbnail and matching");
  // A locally generated high-resolution noise PNG exercises the real browser
  // encoder and the multipart payload without uploading any customer data.
  const large=await owner.evaluate(()=>{
    const c=document.createElement("canvas");c.width=2000;c.height=1200;
    const ctx=c.getContext("2d"),im=ctx.createImageData(c.width,c.height);
    let seed=13;for(let i=0;i<im.data.length;i+=4){seed=(Math.imul(seed,1664525)+1013904223)>>>0;const v=seed>>>26;im.data[i]=120+v;im.data[i+1]=90+v;im.data[i+2]=60+v;im.data[i+3]=255;}
    ctx.putImageData(im,0,0);return c.toDataURL("image/png").split(",")[1];
  });
  const largeBytes=Buffer.from(large,"base64");
  check(largeBytes.length>350*1024&&largeBytes.length<=5*1024*1024,"large photo fixture within input bounds");
  await owner.locator(".dish-row").first().click();
  await owner.locator(".dish-entry[open] input[type=file]").setInputFiles({name:"large.png",mimeType:"image/png",buffer:largeBytes});
  await owner.locator(".dish-entry[open]").getByRole("button",{name:"Загрузить фото",exact:true}).click();
  await owner.getByText("Фото загружено:",{exact:false}).waitFor();
  check(uploadedPhotos.length===1&&uploadedPhotos[0].dish==="dish-1"&&uploadedPhotos[0].expectedVersion===7&&fixtureMenuVersion===8,"single photo assigned to correct dish using current revision");
  check(uploadedPhotos[0].size<largeBytes.length&&uploadedPhotos[0].type==="image/webp","single upload compressed before network");
  const dimensions=await owner.evaluate(async data=>{const img=new Image();img.src="data:image/webp;base64,"+data;await img.decode();return [img.naturalWidth,img.naturalHeight]},uploadedPhotos[0].data.toString("base64"));
  check(dimensions[0]===1600&&dimensions[1]===960,"optimized dimensions preserve aspect ratio");
  await owner.locator("#editor-tools > summary").click();
  await owner.locator('#bulk-photo-panel input[type="file"]').setInputFiles([
    {name:"Буррата.png",mimeType:"image/png",buffer:largeBytes},
    {name:"Брускетта с томатами.png",mimeType:"image/png",buffer:largeBytes}
  ]);
  await owner.waitForFunction(()=>document.querySelectorAll(".bulk-thumb:not([hidden])").length===2);
  check((await owner.locator("#bulk-photo-panel select").evaluateAll(nodes=>nodes.map(node=>node.value))).join(",")==="dish-2,dish-1","bulk files matched to distinct dishes");
  owner.once("dialog",dialog=>dialog.accept());
  await owner.getByRole("button",{name:"Загрузить выбранные фото",exact:true}).click();
  await owner.getByText("Готово: 2 из 2 фотографий",{exact:false}).waitFor();
  check(uploadedPhotos.length===3&&uploadedPhotos[1].dish==="dish-2"&&uploadedPhotos[2].dish==="dish-1"&&uploadedPhotos.slice(1).every(photo=>photo.size<largeBytes.length),"bulk upload compressed and scoped");
  check(uploadedPhotos.slice(1).map(photo=>photo.expectedVersion).join(",")==="8,9"&&fixtureMenuVersion===10,"bulk uploads chain committed menu revisions");
  console.log("PASS browser photo optimization: "+largeBytes.length+" -> "+uploadedPhotos[0].size+" bytes; 2000x1200 -> 1600x960");
  await owner.locator("#editor-tools > summary").click();
  const importText=owner.locator("#text-import-panel textarea");
  await importText.fill("[Кухня: Закуски]\nБуррата | 650");
  await owner.getByRole("button",{name:"Проверить список",exact:true}).click();
  check(await owner.locator("#text-import-panel .import-error").count()>0,"duplicate existing dish rejected");
  check(await owner.getByRole("button",{name:"Добавить в редактор",exact:true}).isDisabled(),"invalid import cannot apply");
  check(await owner.locator("#save-menu-button").isDisabled(),"typing import does not dirty menu");
  await importText.fill("[Кухня: Закуски]\nСуп | 490 | 300 г\n[Бар: Напитки]\nМорс | 150 | 250 мл");
  await owner.getByRole("button",{name:"Проверить список",exact:true}).click();
  check(await owner.getByRole("button",{name:"Добавить в редактор",exact:true}).isEnabled(),"valid import available");
  await owner.screenshot({path:join(out,"owner-import-390.png"),fullPage:true,animations:"disabled"});captures++;
  await owner.getByRole("button",{name:"Добавить в редактор",exact:true}).click();
  check(await owner.locator("#save-menu-button").isEnabled(),"import staged in editor");
  check(await owner.locator('input').evaluateAll(nodes=>nodes.some(n=>n.value==="Суп")&&nodes.some(n=>n.value==="Буррата")&&nodes.some(n=>n.value==="Морс")),"import preserves existing dishes and adds new ones");
  await owner.locator(".dish-row").first().click();
  const dishEditor=owner.locator(".dish-entry[open]").first();
  await dishEditor.getByLabel("Блюдо",{exact:true}).fill("Брускетта — новый вариант");
  check(await dishEditor.locator(".dish-row-copy strong").textContent()==="Брускетта — новый вариант","dish summary reflects draft name");
  await dishEditor.getByLabel("Блюдо опубликовано",{exact:true}).uncheck();
  check(await dishEditor.locator(".dish-row-copy small").textContent()==="Скрыто","dish summary reflects availability");
  await owner.locator(".category-card").first().getByRole("button",{name:"＋ Добавить блюдо",exact:true}).click();
  check(await owner.locator(".dish-entry[open]").last().getByLabel("Блюдо",{exact:true}).inputValue()==="Новое блюдо","new dish opens editor");
  console.log("PASS compact dish editor and draft state");
  fixtureMenuVersion++;
  await owner.locator("#save-menu-button").click();
  await owner.getByText("Меню уже изменено в другой вкладке",{exact:false}).waitFor();
  check(menuWriteAttempts.length===1&&menuWriteAttempts[0].expected_version===10,"stale version sent with publication");
  check(await owner.locator("#save-menu-button").isEnabled(),"conflicted draft stays editable");
  check(await owner.locator(".dish-row-copy strong").first().textContent()==="Брускетта — новый вариант","draft name preserved after conflict");
  owner.once("dialog",dialog=>dialog.dismiss());
  await owner.getByRole("button",{name:"Обновить меню",exact:true}).click();
  check(await owner.locator(".dish-row-copy strong").first().textContent()==="Брускетта — новый вариант","cancel reload retains draft");
  owner.once("dialog",dialog=>dialog.accept());
  await owner.getByRole("button",{name:"Обновить меню",exact:true}).click();
  await owner.waitForFunction(()=>document.querySelector(".dish-row-copy strong")?.textContent==="Брускетта с томатами");
  check(await owner.locator("#save-menu-button").isDisabled(),"explicit reload loads clean current version");
  console.log("PASS stale owner draft conflict and explicit recovery");

  await owner.locator("#editor-tools > summary").click();
  const prices=owner.locator("#price-batch");
  const delta=prices.locator("input"),calculate=prices.locator("button").first(),stage=prices.locator("button").last();
  await delta.fill("-100");await calculate.click();
  check(await stage.isDisabled(),"invalid price blocks batch");
  await delta.fill("10");await calculate.click();
  check((await prices.innerText()).includes("390 → 429")&&(await prices.innerText()).includes("650 → 715"),"preview percentages");
  check(await owner.locator("#save-menu-button").isDisabled(),"preview does not change menu");
  await prices.locator("select").last().selectOption("amount");
  check(await stage.isDisabled(),"mode change invalidates preview");
  await delta.fill("-10");await calculate.click();
  check((await prices.innerText()).includes("390 → 380"),"fixed adjustment");
  await prices.screenshot({path:join(out,"owner-price-batch.png")});
  await stage.click();
  check(await owner.locator(".dish-row-price").first().innerText()==="380 ₽"&&await owner.locator("#save-menu-button").isEnabled(),"batch staged without publishing");
  await owner.close();
  console.log("PASS text import validation and append-only staging");
  {
    const wide=await browser.newPage({viewport:{width:1920,height:1024},reducedMotion:"reduce"});
    await wide.route("**/*",route=>route.request().url().startsWith(origin)?route.continue():route.abort());
    await wide.goto(origin+"/platform/info");
    await wide.locator("#hero-preview .real-phone").waitFor();
    const bounds=await wide.evaluate(()=>({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,phone:document.querySelector(".real-phone").getBoundingClientRect().bottom,button:document.querySelector("#hero-open").getBoundingClientRect().bottom,height:innerHeight}));
    check(bounds.scroll<=bounds.width+1,"desktop hero has no horizontal scrolling");
    check(bounds.phone<=bounds.height && bounds.button<=bounds.height,"desktop phone and demo button fit viewport");
    await wide.screenshot({path:join(out,"commercial-desktop-fit.png"),animations:"disabled"});await wide.close();
  }
  {
    const metrics=await browser.newPage({viewport:{width:1280,height:900},reducedMotion:"no-preference"});
    await metrics.route("**/*",route=>route.request().url().startsWith(origin)?route.continue():route.abort());
    await metrics.goto(origin+"/platform/info");
    await metrics.locator(".value-strip").scrollIntoViewIfNeeded();
    await metrics.waitForFunction(()=>{const el=document.querySelector('[data-count="15"]');return el.closest("article").classList.contains("is-visible")&&parseInt(el.textContent,10)<15;});
    await metrics.waitForFunction(()=>document.querySelector('[data-count="15"]').textContent==="15 блюд");
    check(await metrics.locator(".value-strip strong").allTextContents().then(v=>v.join("|")==="0 ₽|15 блюд|6 дизайнов|1 QR-код"),"animated metrics keep their correct final values");
    await metrics.close();
  }
  for(const width of [320,375,390,430,1280]){
    const sales=await browser.newPage({viewport:{width,height:900}});
    await sales.route("**/*",route=>route.request().url().startsWith(origin)?route.continue():route.abort());
    await sales.route("**/api/platform/contact",route=>route.fulfill({json:{whatsapp:"12025550123",instagram:"fixture_contact",demo_run:"12345"}}));
    await sales.goto(origin+"/platform/info");
    await sales.locator("#whatsapp-contact").waitFor({state:"visible"});
    check(await sales.locator(".plan").count()===4,"four commercial plans");
    check(await sales.locator("#footer-whatsapp").getAttribute("href")==="https://wa.me/12025550123","footer uses configured WhatsApp");
    check(await sales.locator("#footer-instagram").getAttribute("href")==="https://instagram.com/fixture_contact","footer uses configured Instagram");
    check(await sales.locator(".site-footer a[href^='#']").evaluateAll(links=>links.every(link=>document.querySelector(link.getAttribute("href")))),"footer section links lead to existing content");

    check(await sales.locator(".hero-insight").count()===3,"analytics, cart and design cards shown");
    check(await sales.locator(".value-strip article").count()===4&&await sales.locator(".steps-grid article").count()===3&&await sales.locator(".feature-grid article").count()===9,"commercial benefits and product explanation");
    check(await sales.locator("[data-hero-theme]").count()===6,"six interactive commercial designs");
    check(await sales.locator("#demos").count()===1&&await sales.locator("#demo-catalog").count()===0,"one demo gallery");
    check(await sales.locator('[data-tour="menu"]').getAttribute("aria-pressed")==="true","real menu is visible on entry");
    await sales.locator("#hero-preview img.real-menu-image").waitFor();
    check(await sales.locator("#hero-preview iframe").count()===0,"no embedded menu");
    await sales.screenshot({path:join(out,"commercial-initial-"+width+".png"),animations:"disabled",fullPage:false});
    await sales.screenshot({path:join(out,"commercial-hero-"+width+".png"),animations:"disabled",fullPage:false});captures++;
    for(const theme of ["minimal","modern","warm","cartel","bistro","luxury"]){
      await sales.locator('[data-hero-theme="'+theme+'"]').click();
      await sales.waitForFunction(theme=>{const img=document.querySelector("#hero-preview img.real-menu-image");return img?.getAttribute("src")==="/commercial-preview/"+theme+".png"&&img.complete&&img.naturalWidth>0},theme);
      check((await sales.locator("#hero-preview img.real-menu-image").evaluate(el=>getComputedStyle(el).objectPosition)).endsWith("0%"),"menu screenshot starts at its top edge");
      check(await sales.locator('[data-hero-theme="'+theme+'"]').getAttribute("aria-pressed")==="true","hero theme selection is accessible");
      check(await sales.locator('[data-hero-theme][aria-pressed=true]').count()===1,"only one selected style");
      check(await sales.locator("#hero-open").getAttribute("href")==="/platform/demo/"+theme,"hero opens selected live menu");
    }
    const stableHeight=await sales.locator("#demos").evaluate(el=>el.getBoundingClientRect().height);
    await sales.locator('[data-tour="edit"]').click();
    check(Math.abs(await sales.locator("#demos").evaluate(el=>el.getBoundingClientRect().height)-stableHeight)<2,"demo height stays fixed for price tab");
    if(width<=430)check(await sales.locator(".edit-preview").evaluate(el=>el.getBoundingClientRect().height<390),"mobile price demo compact");
    await sales.locator("#tour-price").fill("475");
    await sales.locator(".demo-action").click();
    check(await sales.locator("#hero-preview .mini-price").first().innerText()==="475 ₽","price updates on the menu preview");
    check((await sales.locator("#hero-preview").innerText()).includes("настоящем меню"),"demo clearly distinguishes real publishing");
    await sales.locator('[data-tour="analytics"]').click();
    check((await sales.locator("#hero-preview").innerText()).includes("Пример, не данные реального ресторана"),"analytics clearly identified as example");
    check((await sales.locator("#hero-preview").innerText()).includes("PREMIUM"),"advanced analytics availability identified");
    check(await sales.locator("#motion-toggle").getAttribute("aria-label")==="Запустить анимацию","pause control clearly offers resuming");
    check(await sales.locator("#motion-toggle .motion-label").textContent()==="Продолжить","pause control has a visible label");
    const separate=await sales.evaluate(()=>{const card=document.querySelector(".analytics-showcase").getBoundingClientRect(),button=document.querySelector("#hero-open").getBoundingClientRect(),stage=document.querySelector("#hero-preview").getBoundingClientRect();return stage.bottom<=button.top+1&&card.bottom<=button.top+1});
    check(separate,"analytics stays above the full menu button");
    if(width===1280){await sales.locator("#hero-preview").hover();await sales.locator("#hero-preview").evaluate(el=>el.scrollTop=el.scrollHeight);const before=await sales.evaluate(()=>window.scrollY);await sales.mouse.wheel(0,600);await sales.waitForTimeout(300);check(await sales.evaluate(()=>window.scrollY)>before,"page scrolls when pointer is over analytics");}
    check(Math.abs(await sales.locator("#demos").evaluate(el=>el.getBoundingClientRect().height)-stableHeight)<2,"demo height stays fixed for analytics");
    check(await sales.locator(".analytics-count").allTextContents().then(v=>v.join(",")==="95,156,120,180,145,250,302"),"daily sample counts are visible");
    check(await sales.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),"interactive tour has no horizontal overflow");
    await sales.screenshot({path:join(out,"commercial-analytics-"+width+".png"),animations:"disabled",fullPage:false});
    await sales.locator('[data-tour="menu"]').click();
    await sales.waitForFunction(()=>{const img=document.querySelector("#hero-preview img.real-menu-image");return img?.getAttribute("src")==="/commercial-preview/luxury.png"&&img.complete&&img.naturalWidth>0});
    check(await sales.locator("#hero-preview iframe").count()===0,"return to static menu preview");
    await sales.locator("#trial-cta").click();
    check(await sales.locator("#request-plan").inputValue()==="FREE","free CTA selects FREE");
    check((await sales.locator("#request-text").inputValue()).includes("FREE"),"free request is explicit");
    check(await sales.locator("#faq").count()===1&&await sales.locator(".pricing-notes").innerText().then(v=>v.includes("заказы не отправляет")),"concise honest limitations");
    check(await sales.locator(".plan .monthly").allTextContents().then(values=>values.join("|")==="0 ₽ навсегда|990 ₽ / мес.|1 900 ₽ / мес.|2 900 ₽ / мес."),"approved commercial prices");
    check(await sales.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),"commercial page no horizontal overflow");
    if(width<=430)check(await sales.evaluate(()=>{const a=document.querySelector(".hero-copy").getBoundingClientRect(),b=document.querySelector(".hero-card").getBoundingClientRect();return b.top>=a.bottom-1&&b.width>=window.innerWidth*.75;}),"mobile hero stacks demo below text with usable width");
    check(await sales.locator(".wordmark").textContent().then(t=>t.trim().replace(/\s+/g," ").toLowerCase()==="qr menu chr"),"commercial brand");
    check(await sales.locator("#plans .section-head").innerText().then(v=>v.includes("Подключение бесплатно")),"free setup disclosed");
    check(await sales.locator("#plans .included").count()===0 && await sales.locator(".plan .features").count()===4,"features inside each plan");
    check(await sales.locator(".plan .features").evaluateAll(els=>els.every(el=>el.querySelectorAll("li").length>=7)),"complete feature lists");
    check(await sales.locator(".plan .price").allTextContents().then(v=>v.join("|")==="0 ₽ подключение|0 ₽ подключение|0 ₽ подключение|0 ₽ подключение"),"all setup fees are zero");
    if(width<=800){
      check(await sales.locator("#pricing-track").evaluate(el=>el.scrollWidth>el.clientWidth),"mobile tariffs are swipeable");
      check(await sales.locator("#pricing-prev").isDisabled(),"first tariff has no previous");
      check(await sales.locator("#pricing-track").evaluate(el=>el.clientHeight<=el.firstElementChild.offsetHeight+24),"carousel fits selected card height");
      await sales.locator("#pricing-next").click();
      await sales.waitForFunction(()=>document.querySelector("#pricing-position").textContent==="2 / 4");
      check(await sales.locator("#pricing-track").evaluate(el=>el.scrollLeft>0),"next button scrolls cards");
      await sales.locator("#pricing-next").click();await sales.waitForFunction(()=>document.querySelector("#pricing-position").textContent==="3 / 4");
      await sales.locator("#pricing-next").click();await sales.waitForFunction(()=>document.querySelector("#pricing-position").textContent==="4 / 4");
      check(await sales.locator("#pricing-next").isDisabled(),"last tariff has no next");
      await sales.locator("#pricing-prev").click();await sales.waitForFunction(()=>document.querySelector("#pricing-position").textContent==="3 / 4");
      await sales.locator("#pricing-track").evaluate(el=>el.scrollTo({left:0,behavior:"instant"}));
      await sales.waitForFunction(()=>document.querySelector("#pricing-position").textContent==="1 / 4");
      await sales.screenshot({path:join(out,"commercial-carousel-"+width+".png"),animations:"disabled"});
    }else{
      check(await sales.locator(".plan").evaluateAll(els=>els.every(el=>{const r=el.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1;})),"all prices fit desktop");
      check(await sales.locator(".plan").evaluateAll(els=>els.every(el=>Math.abs(el.getBoundingClientRect().top-els[0].getBoundingClientRect().top)<2)),"desktop plans in one row");
    }
    await sales.locator("#plans h2").scrollIntoViewIfNeeded();
    await sales.screenshot({path:join(out,"commercial-plans-"+width+".png"),animations:"disabled"});
    await sales.getByRole("button",{name:"Выбрать BUSINESS",exact:true}).click();
    check(await sales.locator("#request-plan").inputValue()==="BUSINESS","request selected tariff");
    check((await sales.locator("#request-text").inputValue()).includes("BUSINESS"),"request text updated");
    await sales.locator("#restaurant-name").fill("Тест & кафе");
    const contactUrl=new URL(await sales.locator("#whatsapp-contact").getAttribute("href"));
    check(contactUrl.hostname==="wa.me"&&contactUrl.pathname==="/12025550123"&&contactUrl.searchParams.get("text").includes("BUSINESS")&&contactUrl.searchParams.get("text").includes("Тест & кафе"),"WhatsApp link includes encoded chosen tariff and restaurant");
    check(await sales.locator("#instagram-contact").getAttribute("href")==="https://ig.me/m/fixture_contact","Instagram direct link");
    check(await sales.locator("#request-text").isVisible(),"request can be reviewed");
    check(await sales.locator('[data-request-plan="BUSINESS"]').getAttribute("aria-pressed")==="true","pricing selection is reflected in plan buttons");
    await sales.locator('[data-request-plan="PREMIUM"]').click();
    check(await sales.locator("#request-plan").inputValue()==="PREMIUM"&&(await sales.locator("#request-text").inputValue()).includes("PREMIUM"),"plan button updates request");
    check(new URL(await sales.locator("#whatsapp-contact").getAttribute("href")).searchParams.get("text").includes("PREMIUM"),"plan button updates WhatsApp link");
    await sales.evaluate(()=>Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText:async text=>{window.__copiedRequest=text}}}));
    await sales.locator("#copy-request").click();
    check(await sales.evaluate(()=>window.__copiedRequest.includes("PREMIUM")&&window.__copiedRequest.includes("Тест & кафе")),"copy uses current request");
    check((await sales.locator("#copy-status").innerText()).includes("скопирован"),"copy success is announced");
    await sales.locator("#connect").scrollIntoViewIfNeeded();
    await sales.screenshot({path:join(out,"commercial-connect-"+width+".png"),animations:"disabled"});
    await sales.locator("#features").scrollIntoViewIfNeeded();
    await sales.screenshot({path:join(out,"commercial-features-"+width+".png"),animations:"disabled"});
    await sales.screenshot({path:join(out,"commercial-"+width+".png"),fullPage:true,animations:"disabled"});captures++;
    await sales.close();
  }
  console.log("PASS commercial page pricing and mobile layout");
  for(const theme of new Set(skins.map(([template])=>template))){
    const demo=await browser.newPage({viewport:{width:390,height:844},reducedMotion:"reduce"});
    await demo.route("**/*",route=>route.request().url().startsWith(origin)?route.continue():route.abort());
    await demo.goto(origin+"/platform/demo/"+theme);
    await demo.locator(".dish-photo").first().waitFor({timeout:6000});
    const photos=demo.locator(".dish-photo");
    check(await photos.count()===commercialPhotos.length,theme+": complete demo");
    await photos.evaluateAll(nodes=>Promise.all(nodes.map(img=>{img.loading="eager";return img.decode()})));
    check(await photos.evaluateAll(nodes=>nodes.every(img=>img.naturalWidth>200&&img.src.startsWith(location.origin+"/commercial-demo-photos/"))),theme+": built photos");
    await demo.screenshot({path:join(out,"photo-menu-"+theme+".png"),fullPage:true});captures++;
    if(theme==="minimal"||theme==="bistro"){
      await demo.locator("#theme-toggle").click();
      check(await demo.locator("html").getAttribute("data-theme")==="dark",theme+": dark screenshot theme");
      await demo.screenshot({path:join(out,"photo-menu-"+theme+"-dark.png"),fullPage:true});captures++;
      await demo.locator("#theme-toggle").click();
    }
    await demo.locator(".dish-open").first().click();
    await demo.locator("#dish-detail img").evaluate(img=>img.decode());
    await demo.screenshot({path:join(out,"photo-detail-"+theme+".png")});captures++;
    await demo.close();
  }

} catch(error) {
  failures.push("Setup/misc: "+(error.stack||error.message));
} finally {
  await browser?.close();
  await new Promise(resolve=>server.close(resolve));
}
console.log("Saved "+captures+" browser screenshots in "+out);
if (failures.length) {
  console.error(failures.length+" browser audit failure(s):\n"+failures.join("\n"));
  process.exitCode=1;
}
