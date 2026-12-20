// Local SQLite-only test adapter. Does not emulate Cloudflare runtime or R2.
// The ordinary integration test still uses Wrangler unless QR_TEST_SQLITE=1.
import {DatabaseSync} from "node:sqlite";
import {readdirSync,readFileSync} from "node:fs";
import {join} from "node:path";
export function sqliteTestProxy(){
 const db=new DatabaseSync(":memory:");
 for(const f of readdirSync("migrations").filter(x=>x.endsWith(".sql")).sort())db.exec(readFileSync(join("migrations",f),"utf8"));
 const statement=(sql,args=[])=>{
  const stmt=()=>db.prepare(sql);
  const execute=()=>{
   const q=stmt();
   if(q.columns().length)return {success:true,results:q.all(...args).map(r=>({...r})),meta:{changes:0}};
   const r=q.run(...args);return {success:true,results:[],meta:{changes:Number(r.changes),last_row_id:Number(r.lastInsertRowid)}};
  };
  return {bind:(...values)=>statement(sql,values),first:async column=>{const x=stmt().get(...args);return x?(column?x[column]:{...x}):null;},all:async()=>execute(),run:async()=>execute(),execute};
 };
 return {env:{DB:{prepare:sql=>statement(sql),async batch(stmts){db.exec("BEGIN");try{const out=stmts.map(s=>s.execute());db.exec("COMMIT");return out;}catch(e){db.exec("ROLLBACK");throw new Error("D1_ERROR: "+e.message,{cause:e});}}}},dispose:async()=>db.close()};
}
