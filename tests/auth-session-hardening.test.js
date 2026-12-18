import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createHash, webcrypto } from "node:crypto";
import { handleAuth, hashPassword, verifyPassword } from "../src/auth.js";
import { handleOwner } from "../src/owner.js";

if (!globalThis.crypto) globalThis.crypto = webcrypto;
const BASE="https://example.test";
const PASSWORD="Current-owner-password-123!";
const NEXT="New-owner-password-456!";
const TOKEN="existing-test-session";
const hash=(value)=>createHash("sha256").update(value).digest("hex");
const expiry="2099-01-01T00:00:00Z";
function request(path, body, token) {
  return new Request(BASE+path,{method:body===undefined?"GET":"POST",
    headers:{"content-type":"application/json",origin:BASE,"cf-connecting-ip":"192.0.2.1",
      ...(token?{cookie:"qr_session="+token}:{})},
    ...(body===undefined?{}:{body:JSON.stringify(body)})});
}
async function fixture(t) {
  const db=new DatabaseSync(":memory:");
  t.after(()=>db.close());
  db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,email TEXT,password_hash TEXT,password_salt TEXT,password_iterations INTEGER,is_active INTEGER,is_platform_admin INTEGER);
    CREATE TABLE sessions(token_hash TEXT PRIMARY KEY,user_id TEXT,expires_at TEXT);
    CREATE TABLE restaurant_users(user_id TEXT,restaurant_id TEXT,role TEXT);
    CREATE TABLE restaurants(id TEXT PRIMARY KEY,slug TEXT,name TEXT,currency TEXT,template_key TEXT,timezone TEXT,analytics_level TEXT,cart_enabled INTEGER,plan_key TEXT,brand_subtitle TEXT,brand_accent TEXT,brand_logo TEXT,is_active INTEGER,offer_version INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE login_rate_limits(bucket_key TEXT PRIMARY KEY,attempts INTEGER,window_started_at TEXT,blocked_until TEXT);`);
  const cred=await hashPassword(PASSWORD);
  db.prepare("INSERT INTO users VALUES(?,?,?,?,?,1,0)").run("u1","owner@example.test",cred.password_hash,cred.password_salt,cred.password_iterations);
  db.prepare("INSERT INTO sessions VALUES(?,?,?)").run(hash(TOKEN),"u1",expiry);
  db.exec("INSERT INTO restaurant_users VALUES('u1','r1','owner'); INSERT INTO restaurants(id,slug,name,is_active,plan_key) VALUES('r1','my-cafe','My Cafe',1,'start'),('r2','other-cafe','Other Cafe',1,'premium')");
  // A minimal D1 adapter that executes actual SQLite SQL, including atomic
  // batches. The one-shot hook simulates a competing write before a batch.
  let beforeBatch;
  function prepare(sql) {
    const bind=(...args)=>{
      const bindings=Object.fromEntries(args.map((arg,i)=>[String(i+1),arg]));
      const call=(method)=>args.length?db.prepare(sql)[method](bindings):db.prepare(sql)[method]();
      return {sql,async first(){return call("get")||null;},
        async all(){return {results:call("all")};},
        async run(){return {success:true,meta:{changes:Number(call("run").changes)}};}};
    };
    return {bind,...bind()};
  }
  const env={DB:{prepare,async batch(statements){
    if(beforeBatch&&beforeBatch.match(statements)){const hook=beforeBatch;beforeBatch=null;hook.run();}
    db.exec("BEGIN");
    try{const results=[];for(const stmt of statements)results.push(await stmt.run());db.exec("COMMIT");return results;}
    catch(error){db.exec("ROLLBACK");throw error;}
  }}};
  return {db,env,cred,hook(match,run){beforeBatch={match,run};}};
}
const login=(env,email="owner@example.test",password=PASSWORD)=>handleAuth(request("/api/auth/login",{email,password}),env,"/api/auth/login");
const rotate=(env)=>handleAuth(request("/api/auth/password",{current_password:PASSWORD,new_password:NEXT},TOKEN),env,"/api/auth/password");

test("successful login preserves aggregate IP budget and responses are not cacheable",async(t)=>{
  const {db,env}=await fixture(t);
  for(let i=0;i<29;i++)assert.equal((await login(env,"missing"+i+"@example.test")).status,401);
  const success=await login(env);
  assert.equal(success.status,200);
  assert.equal(success.headers.get("cache-control"),"no-store");
  assert.match(success.headers.get("set-cookie"),/^qr_session=/);
  assert.equal(db.prepare("SELECT attempts FROM login_rate_limits WHERE bucket_key=?").get(hash("login-ip:192.0.2.1")).attempts,30);
  const blocked=await login(env,"another@example.test");
  assert.equal(blocked.status,429);
  assert.equal(blocked.headers.get("cache-control"),"no-store");
  const me=await handleAuth(request("/api/auth/me",undefined,TOKEN),env,"/api/auth/me");
  assert.equal(me.status,200);
  assert.equal(me.headers.get("cache-control"),"no-store");
});

test("login verified before a password change cannot mint a stale session",async(t)=>{
  const {db,env,hook}=await fixture(t);
  const newCred=await hashPassword(NEXT);
  hook(stmts=>stmts.some(s=>s.sql.includes("INSERT INTO sessions")),()=>{
    db.prepare("UPDATE users SET password_hash=?,password_salt=? WHERE id='u1'").run(newCred.password_hash,newCred.password_salt);
    db.exec("DELETE FROM sessions WHERE user_id='u1'");
    db.prepare("INSERT INTO sessions VALUES(?,?,?)").run(hash("winner"),"u1",expiry);
  });
  const response=await login(env);
  assert.equal(response.status,401);
  assert.equal(response.headers.get("set-cookie"),null);
  assert.deepEqual(db.prepare("SELECT token_hash FROM sessions").all().map(r=>r.token_hash),[hash("winner")]);
  assert.equal((await login(env,"owner@example.test",NEXT)).status,200);
});

test("password change atomically revokes old sessions and issues a new one",async(t)=>{
  const {db,env}=await fixture(t);
  db.prepare("INSERT INTO sessions VALUES(?,?,?)").run(hash("second-device"),"u1",expiry);
  const response=await rotate(env);
  assert.equal(response.status,200);
  const token=response.headers.get("set-cookie").match(/^qr_session=([^;]+)/)[1];
  assert.deepEqual(db.prepare("SELECT token_hash FROM sessions").all().map(r=>r.token_hash),[hash(token)]);
  assert.equal(await verifyPassword(NEXT,db.prepare("SELECT * FROM users WHERE id='u1'").get()),true);
  assert.equal((await handleAuth(request("/api/auth/me",undefined,TOKEN),env,"/api/auth/me")).status,401);
  assert.equal((await handleAuth(request("/api/auth/me",undefined,token),env,"/api/auth/me")).status,200);
});

test("losing password rotation cannot revoke winning session or overwrite credentials",async(t)=>{
  const {db,env,hook}=await fixture(t);
  const winning=await hashPassword("Other-winning-password-789!");
  hook(stmts=>stmts.some(s=>s.sql.includes("UPDATE users SET password_hash")),()=>{
    db.prepare("UPDATE users SET password_hash=?,password_salt=? WHERE id='u1'").run(winning.password_hash,winning.password_salt);
    db.exec("DELETE FROM sessions WHERE user_id='u1'");
    db.prepare("INSERT INTO sessions VALUES(?,?,?)").run(hash("winner"),"u1",expiry);
  });
  const response=await rotate(env);
  assert.equal(response.status,401);
  assert.equal(response.headers.get("set-cookie"),null);
  assert.deepEqual(db.prepare("SELECT token_hash FROM sessions").all().map(r=>r.token_hash),[hash("winner")]);
  assert.equal(db.prepare("SELECT password_hash FROM users WHERE id='u1'").get().password_hash,winning.password_hash);
});

test("revoked initiating session cannot change password",async(t)=>{
  const {db,env,hook,cred}=await fixture(t);
  hook(stmts=>stmts.some(s=>s.sql.includes("UPDATE users SET password_hash")),()=>db.exec("DELETE FROM sessions"));
  assert.equal((await rotate(env)).status,401);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sessions").get().n,0);
  assert.equal(db.prepare("SELECT password_hash FROM users WHERE id='u1'").get().password_hash,cred.password_hash);
});

test("owner cannot access another restaurant menu, analytics, branding or media",async(t)=>{
  const {env}=await fixture(t);
  for(const [method,suffix] of [["GET","menu"],["PUT","menu"],["GET","analytics"],["PUT","branding"],["PUT","template"],["GET","preview"],["POST","media"],["DELETE","media/0123456789abcdef01234567"]]){
    const path="/api/owner/other-cafe/"+suffix;
    const req=new Request(BASE+path,{method,headers:{origin:BASE,cookie:"qr_session="+TOKEN}});
    const response=await handleOwner(req,env,path);
    assert.equal(response.status,404,method+" "+suffix);
  }
  const path="/api/owner/my-cafe/branding";
  assert.equal((await handleOwner(new Request(BASE+path,{method:"PUT",headers:{origin:BASE,cookie:"qr_session="+TOKEN}}),env,path)).status,403);
});
