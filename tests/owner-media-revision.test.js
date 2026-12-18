import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createHash, webcrypto } from "node:crypto";
import { handleOwner } from "../src/owner.js";

if (!globalThis.crypto) globalThis.crypto = webcrypto;
const BASE="https://example.test";
const TOKEN="test-session";
const ID="0123456789abcdef01234567";
const KEY="my-cafe/"+ID+".png";
const ROOT="/api/owner/my-cafe";
const PNG=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR2sAAAAASUVORK5CYII=","base64");

function fixture(t){
  const db=new DatabaseSync(":memory:");
  t.after(()=>db.close());
  db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,email TEXT,is_platform_admin INTEGER,is_active INTEGER);
    CREATE TABLE sessions(token_hash TEXT PRIMARY KEY,user_id TEXT,expires_at TEXT);
    CREATE TABLE restaurant_users(user_id TEXT,restaurant_id TEXT,role TEXT);
    CREATE TABLE restaurants(id TEXT PRIMARY KEY,slug TEXT,name TEXT,currency TEXT,template_key TEXT,timezone TEXT,analytics_level TEXT,cart_enabled INTEGER,plan_key TEXT,brand_subtitle TEXT,brand_accent TEXT,brand_logo TEXT,is_active INTEGER,offer_version INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE categories(id TEXT,restaurant_id TEXT,title TEXT,group_key TEXT,sort_order INTEGER,is_visible INTEGER,PRIMARY KEY(restaurant_id,id));
    CREATE TABLE dishes(id TEXT,restaurant_id TEXT,category_id TEXT,name TEXT,price TEXT,weight TEXT,description TEXT,tag TEXT,sort_order INTEGER,is_available INTEGER,PRIMARY KEY(restaurant_id,id));
    CREATE TABLE media(id TEXT PRIMARY KEY,restaurant_id TEXT,dish_id TEXT,r2_key TEXT,mime_type TEXT,byte_size INTEGER,alt_text TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE retired_media(restaurant_id TEXT,r2_key TEXT);
    CREATE TRIGGER retire AFTER DELETE ON media BEGIN INSERT INTO retired_media VALUES(OLD.restaurant_id,OLD.r2_key); END;
    CREATE TABLE menu_snapshots(restaurant_id TEXT PRIMARY KEY,version INTEGER,menu_json TEXT,updated_at TEXT);
    CREATE TABLE menu_write_guards(restaurant_id TEXT PRIMARY KEY,expected_version INTEGER,actual_version INTEGER,
      CONSTRAINT menu_revision_conflict CHECK(expected_version=actual_version));
    INSERT INTO users VALUES('u','owner@example.test',0,1);
    INSERT INTO restaurant_users VALUES('u','r','owner');
    INSERT INTO restaurants VALUES('r','my-cafe','Test Cafe','RUB','minimal','Europe/Moscow','off',0,'start',NULL,NULL,NULL,1,1);
    INSERT INTO categories VALUES('food','r','Food','kitchen',0,1);
    INSERT INTO dishes VALUES('dish1','r','food','Soup','100',NULL,NULL,NULL,0,1);
    INSERT INTO menu_snapshots VALUES('r',7,'{}',CURRENT_TIMESTAMP);
  `);
  db.prepare("INSERT INTO sessions VALUES(?,?,?)").run(createHash("sha256").update(TOKEN).digest("hex"),"u","2099-01-01T00:00:00Z");
  db.prepare("INSERT INTO media(id,restaurant_id,dish_id,r2_key,mime_type,byte_size) VALUES(?,?,?,?,?,?)").run(ID,"r","dish1",KEY,"image/png",PNG.length);
  const objects=new Map([[KEY,PNG]]);let beforeBatch,afterPut;
  const stats={puts:0,deletes:0};
  function prepare(sql){
    const bind=(...args)=>{
      const bindings=Object.fromEntries(args.map((arg,i)=>[String(i+1),arg]));
      const call=method=>args.length?db.prepare(sql)[method](bindings):db.prepare(sql)[method]();
      return {sql,async first(){return call("get")||null;},async all(){return {results:call("all")};},
        async run(){return {success:true,meta:{changes:Number(call("run").changes)}};}};
    };
    return {bind,...bind()};
  }
  const env={DB:{prepare,async batch(statements){
    if(beforeBatch){const hook=beforeBatch;beforeBatch=null;hook();}
    db.exec("BEGIN");try{const results=[];for(const stmt of statements)results.push(await stmt.run());db.exec("COMMIT");return results;}
    catch(error){db.exec("ROLLBACK");throw error;}
  }},MEDIA:{async put(key,body){stats.puts++;objects.set(key,Buffer.from(body));if(afterPut){const hook=afterPut;afterPut=null;hook();}},async delete(key){stats.deletes++;objects.delete(key);}}};
  return {db,env,objects,stats,version:()=>db.prepare("SELECT version FROM menu_snapshots WHERE restaurant_id='r'").get().version,
    media:()=>db.prepare("SELECT id,r2_key FROM media WHERE restaurant_id='r'").all(),
    advance(){db.exec("UPDATE menu_snapshots SET version=version+1 WHERE restaurant_id='r'");},
    beforeBatch(fn){beforeBatch=fn;},afterPut(fn){afterPut=fn;}};
}
const headers={origin:BASE,cookie:"qr_session="+TOKEN};
function upload(f,version){
  const form=new FormData();
  form.append("file",new Blob([PNG],{type:"image/png"}),"test.png");
  form.append("dish_id","dish1");
  if(version!==undefined)form.append("expected_version",String(version));
  return handleOwner(new Request(BASE+ROOT+"/media",{method:"POST",headers,body:form}),f.env,ROOT+"/media");
}
function remove(f,id=ID,version){
  const path=ROOT+"/media/"+id;
  const query=version===undefined?"":"?expected_version="+encodeURIComponent(version);
  return handleOwner(new Request(BASE+path+query,{method:"DELETE",headers}),f.env,path);
}
test("stale photo upload is rejected before writing any R2 bytes",async t=>{
  const f=fixture(t);
  const response=await upload(f,6);
  assert.equal(response.status,409);
  assert.equal((await response.json()).error,"menu_revision_conflict");
  assert.equal(f.stats.puts,0);assert.equal(f.version(),7);assert.equal(f.media()[0].id,ID);
});
test("stale photo deletion keeps the current image and revision",async t=>{
  const f=fixture(t);
  const response=await remove(f,ID,6);
  assert.equal(response.status,409);assert.equal(f.media()[0].id,ID);
  assert.equal(f.version(),7);assert.equal(f.stats.deletes,0);
});
test("invalid photo revision is rejected without mutations",async t=>{
  const f=fixture(t);
  for(const version of ["","-1","1.5","01","9007199254740992","NaN"]){
    assert.equal((await upload(f,version)).status,422);
    assert.equal((await remove(f,ID,version)).status,422);
  }
  assert.equal(f.version(),7);assert.equal(f.stats.puts,0);assert.equal(f.media()[0].id,ID);
});
test("upload and deletion return sequential revisions and retain retired bytes",async t=>{
  const f=fixture(t);
  const response=await upload(f,7);
  assert.equal(response.status,201);
  const result=await response.json();
  assert.equal(result.version,8);assert.equal(f.version(),8);
  const newID=result.image_url.split("/").pop();
  assert.equal(f.media()[0].id,newID);
  assert.equal(f.objects.has(KEY),true);
  const removed=await remove(f,newID,8);
  assert.equal(removed.status,200);assert.equal((await removed.json()).version,9);
  assert.equal(f.version(),9);assert.equal(f.media().length,0);
  assert.equal(f.stats.deletes,0);assert.equal(f.objects.size,2);
});
test("concurrent revision during upload rolls back metadata and new orphan bytes",async t=>{
  const f=fixture(t);f.afterPut(()=>f.advance());
  const response=await upload(f,7);
  assert.equal(response.status,409);assert.equal(f.version(),8);
  assert.equal(f.media()[0].id,ID);assert.equal(f.stats.puts,1);
  assert.equal(f.stats.deletes,1);assert.deepEqual([...f.objects.keys()],[KEY]);
});
test("concurrent revision before deletion transaction does not delete image",async t=>{
  const f=fixture(t);f.beforeBatch(()=>f.advance());
  const response=await remove(f,ID,7);
  assert.equal(response.status,409);assert.equal(f.version(),8);
  assert.equal(f.media()[0].id,ID);assert.equal(f.objects.has(KEY),true);
});
test("existing API clients without photo revision remain compatible",async t=>{
  const f=fixture(t);const response=await upload(f);
  assert.equal(response.status,201);assert.equal((await response.json()).version,8);
});
test("invalid category IDs and nonboolean publication flags cannot reach a write batch",async t=>{
  const f=fixture(t);
  const valid={id:"food",title:"Food",group:"kitchen",visible:true,items:[{name:"Soup",price:100,available:true}]};
  for(const section of [{...valid,id:["food"]},{...valid,id:123},{...valid,visible:"false"},{...valid,items:[{name:"Soup",available:"false"}]},{...valid,items:[["Soup",100,null,null,null,null,null,0]]}]){
    const path=ROOT+"/menu";
    const response=await handleOwner(new Request(BASE+path,{method:"PUT",headers:{...headers,"content-type":"application/json"},body:JSON.stringify({expected_version:7,sections:[section]})}),f.env,path);
    assert.equal(response.status,422);assert.equal((await response.json()).error,"validation_failed");
  }
  assert.equal(f.version(),7);assert.equal(f.media()[0].id,ID);
});
