import test from "node:test";
import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {readFile} from "node:fs/promises";
import {sqliteTestProxy} from "./sqlite-d1-test-adapter.mjs";
import QRCode from "qrcode";
import worker from "../src/index.js";

test("TR customer lifecycle: onboarding, login, editor, media, themes, analytics, stable QR, session and tenant security",async t=>{
 const proxy=sqliteTestProxy();t.after(()=>proxy.dispose());
 const objects=new Map(), limiter={limit:async()=>({success:true})}, token=randomBytes(32).toString("hex");
 const env={...proxy.env,MARKET:"TR",ADMIN_TOKEN:token,ADMIN_AUTH_RATE_LIMITER:limiter,ANALYTICS_VIEW_LIMITER:limiter,ANALYTICS_ACTION_LIMITER:limiter,
  MEDIA:{async put(k,v){objects.set(k,new Uint8Array(v))},async get(k){return objects.has(k)?{body:objects.get(k)}:null},async delete(k){objects.delete(k)}},
  ASSETS:{async fetch(req){const p=new URL(req.url).pathname;try{return new Response(await readFile(new URL("../public"+(p==="/menu"?"/menu.html":p),import.meta.url)))}catch{return new Response(null,{status:404})}}}};
 const origin="https://tr-local.example.test";let cookie="";
 const call=(path,method="GET",body,headers={})=>worker.fetch(new Request(origin+path,{method,headers:{origin,...(cookie?{cookie}:{}),...(body!==undefined&&!(body instanceof FormData)?{"content-type":"application/json"}:{}),...headers},...(body!==undefined?{body:body instanceof FormData?body:JSON.stringify(body)}:{})}),env);
 const ok=async(path,method="GET",body,status=200,headers={})=>{const r=await call(path,method,body,headers);const data=await r.json();assert.equal(r.status,status,JSON.stringify(data));return data};
 const admin={authorization:"Bearer "+token},password=randomBytes(20).toString("hex"),email="owner@example.test";
 const create={slug:"sakarya-test",name:"Sakarya Çınar",email,password,offer_version:3,plan_key:"premium"};
 assert.equal((await call("/api/admin/onboard","POST",create)).status,401);
 const created=await ok("/api/admin/onboard","POST",create,201,admin);
 assert.equal(created.restaurant.currency,"₺");assert.equal(created.restaurant.timezone,"Europe/Istanbul");assert.equal(created.public_menu_url,"/sakarya-test");
 assert.equal((await call("/api/admin/onboard","POST",{...create,slug:"cartel"},admin)).status,409);
 await ok("/api/admin/onboard","POST",{...create,slug:"other-test",email:"other@example.test",plan_key:"free"},201,admin);
 assert.equal((await call("/api/owner")).status,401);
 assert.equal((await call("/api/auth/login","POST",{email,password:"wrong"})).status,401);
 const login=await call("/api/auth/login","POST",{email,password});assert.equal(login.status,200);
 const set=login.headers.get("set-cookie");assert.match(set,/HttpOnly; Secure; SameSite=Lax/);cookie=set.split(";")[0];
 const list=await ok("/api/owner");assert.deepEqual(list.restaurants.map(x=>x.slug),["sakarya-test"]);
 assert.equal((await call("/api/owner/other-test")).status,404);
 const p="/api/owner/sakarya-test", pub="/api/public/sakarya-test/menu";
 let draft=(await ok(p)).menu;assert.equal(draft.sections.length,0);
 await ok(p+"/menu","PUT",{expected_version:draft.version,sections:[{id:"sicak",title:"Sıcak yemekler",group:"kitchen",items:[["İçli köfte","125,50"],["Çorba",80]]}]});
 draft=(await ok(p)).menu;assert.equal(draft.sections[0].items.length,2);
 const item=draft.sections[0].items[0];assert.equal(item[0],"İçli köfte");assert.equal(item[1],"125,50");
 const fd=new FormData();fd.append("file",new Blob([Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR2sAAAAASUVORK5CYII=","base64")],{type:"image/png"}),"test.png");fd.append("dish_id",item[6]);fd.append("expected_version",String(draft.version));
 const photo=await ok(p+"/media","POST",fd,201);
 assert.equal((await call(photo.image_url)).status,200);
 assert.equal((await call(photo.image_url.replace("sakarya-test","other-test"))).status,404);
 draft=(await ok(p)).menu;assert.equal(draft.sections[0].items[0][5],photo.image_url);
 draft.sections[0].items[1][7]=false;draft.sections[0].items[0][1]="140";
 await ok(p+"/menu","PUT",{expected_version:draft.version,sections:draft.sections});
 assert.equal((await call(p+"/menu","PUT",{expected_version:draft.version,sections:draft.sections})).status,409);
 let guest=await ok(pub);assert.equal(guest.restaurant.currency,"₺");assert.equal(Number(guest.sections[0].items[0][1]),140);assert.equal(guest.sections[0].items.length,1);
 for(const template_key of ["minimal","luxury","modern","warm","cartel","bistro"]){
  const r=await ok(p+"/template","PUT",{template_key});assert.equal(r.public_url,created.public_menu_url);guest=await ok(pub);assert.equal(guest.restaurant.template_key,template_key);
 }
 await ok(p+"/branding","PUT",{subtitle:"Günün menüsü",accent:"#234567",logo:null});
 assert.equal((await ok(pub)).restaurant.branding.subtitle,"Günün menüsü");
 assert.equal((await call("/api/public/sakarya-test/analytics","POST",{kind:"view"})).status,204);
 const report=await ok(p+"/analytics?days=7");assert.equal(report.timezone,"Europe/Istanbul");assert.equal(report.total,1);
 const menuUrl=origin+created.public_menu_url;
 const img=await QRCode.toDataURL(menuUrl,{width:900,margin:4,errorCorrectionLevel:"M"});
 assert.match(img,/^data:image\/png;base64,/);
 const guestPage=await call(created.public_menu_url);assert.equal(guestPage.status,200);assert.match(await guestPage.text(),/window.__QR_MENU_SLUG__="sakarya-test"/);
 assert.equal((await call("/qr-code.js")).status,200);
 const newPassword=randomBytes(20).toString("hex");
 const changed=await call("/api/auth/password","POST",{current_password:password,new_password:newPassword});assert.equal(changed.status,200);
 assert.equal((await call(p)).status,401);cookie=changed.headers.get("set-cookie").split(";")[0];await ok(p);
 await ok("/api/auth/logout","POST",{});assert.equal((await call(p)).status,401);
});
