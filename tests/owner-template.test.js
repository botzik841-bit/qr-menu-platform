import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

const root="https://example.test";
const restaurant={id:"r-one",slug:"cafe-one",name:"Cafe One",currency:"₽",template_key:"minimal",role:"owner"};
function envFor({signedIn=true,role="owner",slug="cafe-one"}={}){
  const writes=[];
  const state={...restaurant,slug,role};
  const env={
    ASSETS:{async fetch(req){assert.equal(new URL(req.url).pathname,"/menu");return new Response("<html><head><title>Menu</title></head><body>Menu</body></html>")}},
    DB:{prepare(sql){return {bind(...values){return {
      async first(){
        if(sql.includes("FROM sessions s JOIN users u"))return signedIn?{id:"u-one"}:null;
        if(sql.includes("FROM restaurants r JOIN restaurant_users ru"))return values[0]==="u-one"&&values[1]===slug?{...state}:null;
        if(sql.includes("FROM menu_snapshots"))return values[0]===slug?{menu_json:JSON.stringify({restaurant:{name:state.name,template_key:"minimal"},sections:[{id:"food",items:[["Dish",290]]}]}),template_key:state.template_key,cart_enabled:1}:null;
        throw Error("Unexpected SELECT "+sql);
      },
      async run(){assert.match(sql,/^UPDATE restaurants SET template_key = \?1, updated_at = CURRENT_TIMESTAMP WHERE id = \?2 AND is_active = 1 AND \(offer_version<>3 OR plan_key IS NOT NULL OR \?1='minimal'\)$/);assert.equal(values[1],state.id);writes.push(values);state.template_key=values[0];return {success:true,meta:{changes:1}};}
    }}}}}
  };
  return {env,state,writes};
}
function put(slug,key,origin=root,withCookie=true){
  return new Request(root+"/api/owner/"+slug+"/template",{method:"PUT",headers:{"content-type":"application/json",origin,...(withCookie?{cookie:"qr_session=test-token"}:{})},body:JSON.stringify({template_key:key})});
}
function preview(slug,key,cookie=true){
  return new Request(root+"/api/owner/"+slug+"/preview?template="+encodeURIComponent(key),{headers:cookie?{cookie:"qr_session=test-token"}:{}});
}
test("owner switches all six templates without altering menu content or public URL",async()=>{
  const {env,writes,state}=envFor();
  for(const key of ["luxury","minimal","modern","warm","cartel","bistro"]){
    const r=await worker.fetch(put(state.slug,key),env);
    assert.equal(r.status,200);
    assert.deepEqual(await r.json(),{ok:true,template_key:key,public_url:"/"+state.slug});
    const pub=await worker.fetch(new Request(root+"/api/public/"+state.slug+"/menu"),env);
    const data=await pub.json();
    assert.equal(data.restaurant.template_key,key);
    assert.equal(data.restaurant.cart_enabled,true);
    assert.deepEqual(data.sections,[{id:"food",items:[["Dish",290]]}]);
  }
  assert.equal(writes.length,6);
  const same=await worker.fetch(put(state.slug,"bistro"),env);
  assert.equal(same.status,200);assert.equal(writes.length,6);
});
test("authenticated preview is private, validated and does not publish",async()=>{
  const {env,state,writes}=envFor();
  const r=await worker.fetch(preview(state.slug,"warm"),env);
  assert.equal(r.status,200);
  assert.equal(r.headers.get("cache-control"),"no-store");
  assert.match(r.headers.get("content-security-policy"),/frame-ancestors 'none'/);
  const html=await r.text();
  assert.ok(html.includes('window.__QR_MENU_SLUG__="cafe-one"'));
  assert.ok(html.includes('window.__QR_MENU_PREVIEW_TEMPLATE__="warm"'));
  assert.equal(state.template_key,"minimal");assert.equal(writes.length,0);
  assert.equal((await worker.fetch(preview(state.slug,"<script>"),env)).status,422);
  assert.equal((await worker.fetch(preview("other-cafe","warm"),env)).status,404);
  assert.equal((await worker.fetch(preview(state.slug,"warm",false),env)).status,401);
});
test("template updates reject unauthorized, cross-tenant, cross-origin, invalid and legacy requests",async()=>{
  const {env,state,writes}=envFor();
  assert.equal((await worker.fetch(put(state.slug,"warm",root,false),env)).status,401);
  assert.equal((await worker.fetch(put("other-cafe","warm"),env)).status,404);
  assert.equal((await worker.fetch(put(state.slug,"warm","https://evil.test"),env)).status,403);
  assert.equal((await worker.fetch(put(state.slug,"unknown"),env)).status,422);
  assert.equal((await worker.fetch(put(state.slug,null),env)).status,422);
  assert.equal(writes.length,0);
  const viewer=envFor({role:"viewer"});
  assert.equal((await worker.fetch(put(state.slug,"warm"),viewer.env)).status,403);
  const editor=envFor({role:"editor"});
  assert.equal((await worker.fetch(put(state.slug,"warm"),editor.env)).status,200);
  const legacy=envFor({slug:"cartel"});
  assert.equal((await worker.fetch(put("cartel","warm"),legacy.env)).status,409);
  assert.equal((await worker.fetch(preview("cartel","warm"),legacy.env)).status,409);
  assert.equal(legacy.writes.length,0);
});
