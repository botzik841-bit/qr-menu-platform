import test from "node:test";
import assert from "node:assert/strict";
import {checkAvailability} from "../scripts/check-availability.mjs";
const json=data=>new Response(JSON.stringify(data),{headers:{"content-type":"application/json"}});
function fixture({photo="/media/test-rest/abc123",health=true,mime="image/webp",template="minimal",status=200}={}){
 const requests=[];
 const fetcher=async(url,options)=>{
  assert.equal(new URL(url).origin,"https://example.test");
  assert.ok(["GET","HEAD"].includes(options.method));
  assert.equal(options.redirect,"error");
  const path=new URL(url).pathname;requests.push([path,options.method]);
  if(path==="/api/health")return json({ok:health,database:health?"connected":"error",media:"configured"});
  if(path==="/api/public/test-rest/menu")return json({restaurant:{template_key:template},sections:[{items:[["Dish",100,null,null,null,photo]]}]});
  if(path==="/test-rest")return new Response('<main id="content"></main>');
  return new Response(null,{status,headers:{"content-type":mime}});
 };
 return {requests,fetcher};
}
const input={base:"https://example.test",slug:"test-rest",expectedTemplate:"minimal",requirePhoto:true};
test("availability probe checks public D1 menu, HTML and local media using only GET and HEAD",async()=>{
 const f=fixture(),result=await checkAvailability({...input,fetcher:f.fetcher});
 assert.equal(result.ok,true);assert.equal(result.photoChecked,true);assert.equal(result.dishCount,1);
 assert.deepEqual(f.requests,[["/api/health","GET"],["/api/public/test-rest/menu","GET"],["/test-rest","GET"],["/media/test-rest/abc123","HEAD"]]);
});
test("availability probe fails on database, wrong template, missing local photo, broken image or wrong MIME",async()=>{
 for(const opts of [{health:false},{template:"warm"},{photo:"https://other.test/image.jpg"},{photo:"/media/another/abc123"},{mime:"text/html"},{status:404}]){
  const f=fixture(opts);await assert.rejects(checkAvailability({...input,fetcher:f.fetcher}));
 }
 const f=fixture({photo:null});const result=await checkAvailability({...input,requirePhoto:false,fetcher:f.fetcher});
 assert.equal(result.photoChecked,false);assert.equal(f.requests.length,3);
});
