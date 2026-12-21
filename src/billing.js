// RUB prices are for service, independently of the menu currency.
const prices=Object.freeze({start:Object.freeze({connection:4900,monthly:490}),business:Object.freeze({connection:7900,monthly:690}),premium:Object.freeze({connection:11900,monthly:990})});
const v3=Object.freeze({free:Object.freeze({connection:0,monthly:0}),start:Object.freeze({connection:0,monthly:990}),business:Object.freeze({connection:0,monthly:1900}),premium:Object.freeze({connection:0,monthly:2900})});
export const priceFor=(key,version=1)=>{const catalog=version===3?v3:version===1?prices:null;return catalog&&typeof key==="string"&&Object.hasOwn(catalog,key)?catalog[key]:null;};
const billingKey=row=>row.offer_version===3&&row.plan_key===null?"free":row.plan_key;
export function billingDay(now=new Date()){
  const parts=Object.fromEntries(new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Istanbul",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(now).map(x=>[x.type,x.value]));
  return parts.year+"-"+parts.month+"-"+parts.day;
}
export function addMonth(day){
  const [y,m,d]=day.split("-").map(Number);
  const next=new Date(Date.UTC(y,m,1));
  const max=new Date(Date.UTC(next.getUTCFullYear(),next.getUTCMonth()+1,0)).getUTCDate();
  next.setUTCDate(Math.min(d,max));
  return next.toISOString().slice(0,10);
}
export function serviceState(row,today){
  const price=priceFor(billingKey(row),row.offer_version);
  const until=row.service_until||null;
  return {slug:row.slug,name:row.name,plan_key:billingKey(row)||null,...(row.offer_version===3?{offer_version:3}:{}),is_active:row.is_active===1,legacy_locked:row.slug==="cartel",created_at:row.created_at,service_until:until,connection_rub:price?.connection??null,monthly_rub:price?.monthly??null,billing_status:billingKey(row)==="free"?"free":!until?"untracked":until<=today?"overdue":"paid"};
}
const restaurantRows=`SELECT r.id,r.slug,r.name,r.plan_key,r.offer_version,r.is_active,r.created_at,(SELECT MAX(p.service_until) FROM restaurant_payments p WHERE p.restaurant_id=r.id) AS service_until FROM restaurants r`;
// The Turkish market is not authorized to record payments. Its directory must
// not consult or expose any legacy RUB ledger, even if a fixture includes one.
const trDate=now=>new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Istanbul",year:"numeric",month:"2-digit",day:"2-digit"}).format(now);
const trRows="SELECT id,slug,name,plan_key,offer_version,is_active,created_at FROM restaurants";
function trPending(row){
  const free=row.offer_version===3&&row.plan_key===null;
  return {slug:row.slug,name:row.name,plan_key:free?"free":row.plan_key,...(row.offer_version===3?{offer_version:3}:{}),is_active:row.is_active===1,legacy_locked:row.slug==="cartel",created_at:row.created_at,service_until:null,connection_rub:free?0:null,monthly_rub:free?0:null,billing_status:free?"free":"untracked",billing_pending:true};
}
async function listTurkeyRestaurants(env,url,now){
  const q=(url.searchParams.get("q")||"").trim().slice(0,80);
  const after=(url.searchParams.get("after")||"").slice(0,48);
  const filter=url.searchParams.get("status")||"all";
  const filters={all:"1=1",paid:"0=1",overdue:"0=1",free:"offer_version=3 AND plan_key IS NULL",untracked:"NOT (offer_version=3 AND plan_key IS NULL)"};
  if(!Object.hasOwn(filters,filter))return {error:"invalid_status"};
  const rows=await env.DB.prepare(trRows+" WHERE slug > ?1 AND (?2='' OR instr(lower(slug),lower(?2))>0 OR instr(lower(name),lower(?2))>0) AND "+filters[filter]+" ORDER BY slug LIMIT 51").bind(after,q).all();
  const page=rows.results||[];
  const totals=await env.DB.prepare("SELECT COUNT(*) AS restaurants,COALESCE(SUM(is_active),0) AS active FROM restaurants").first();
  return {today:trDate(now),summary:{...totals,overdue:0,monthly_expected_rub:null,received_rub:null},restaurants:page.slice(0,50).map(trPending),next_cursor:page.length>50?page[49].slug:null,billing_pending:true};
}
export async function listRestaurants(env,url,now=new Date()){
  if(env.MARKET==="TR")return listTurkeyRestaurants(env,url,now);
  const today=billingDay(now),month=today.slice(0,7)+"-01";
  const q=(url.searchParams.get("q")||"").trim().slice(0,80);
  const after=(url.searchParams.get("after")||"").slice(0,48);
  const filter=url.searchParams.get("status")||"all";
  const filters={all:"1=1",paid:"service_until > ?3 AND NOT (offer_version=3 AND plan_key IS NULL)",overdue:"service_until <= ?3 AND NOT (offer_version=3 AND plan_key IS NULL)",untracked:"service_until IS NULL AND NOT (offer_version=3 AND plan_key IS NULL)",free:"offer_version=3 AND plan_key IS NULL"};
  if(!Object.hasOwn(filters,filter))return {error:"invalid_status"};
  const rows=await env.DB.prepare("SELECT * FROM ("+restaurantRows+") WHERE slug > ?1 AND (?2='' OR instr(lower(slug),lower(?2))>0 OR instr(lower(name),lower(?2))>0) AND (?3 IS NOT NULL) AND "+filters[filter]+" ORDER BY slug LIMIT 51").bind(after,q,today).all();
  const page=rows.results||[];
  const totals=await env.DB.prepare(`SELECT COUNT(*) AS restaurants,COALESCE(SUM(is_active),0) AS active,
    COALESCE(SUM(CASE WHEN is_active=1 AND service_until IS NOT NULL AND service_until<=?1 AND NOT (offer_version=3 AND plan_key IS NULL) THEN 1 ELSE 0 END),0) AS overdue,
    COALESCE(SUM(CASE WHEN is_active=1 AND service_until IS NOT NULL THEN CASE WHEN offer_version=3 THEN CASE plan_key WHEN 'start' THEN 990 WHEN 'business' THEN 1900 WHEN 'premium' THEN 2900 ELSE 0 END ELSE CASE plan_key WHEN 'start' THEN 490 WHEN 'business' THEN 690 WHEN 'premium' THEN 990 ELSE 0 END END ELSE 0 END),0) AS monthly_expected_rub
    FROM (`+restaurantRows+")").bind(today).first();
  const receipts=await env.DB.prepare("SELECT COALESCE(SUM(amount_rub),0) AS received_rub FROM restaurant_payments WHERE paid_on>=?1 AND paid_on<=?2").bind(month,today).first();
  return {today,summary:{...totals,...receipts},restaurants:page.slice(0,50).map(r=>serviceState(r,today)),next_cursor:page.length>50?page[49].slug:null};
}
export async function restaurantBilling(env,slug,now=new Date()){
  if(env.MARKET==="TR"){
    const row=await env.DB.prepare(trRows+" WHERE slug=?1 LIMIT 1").bind(slug).first();
    return row?{...trPending(row),today:trDate(now),payments:[]}:null;
  }
  const row=await env.DB.prepare(restaurantRows+" WHERE r.slug=?1 LIMIT 1").bind(slug).first();
  if(!row)return null;
  const payments=await env.DB.prepare("SELECT id,kind,plan_key,amount_rub,paid_on,service_from,service_until FROM restaurant_payments WHERE restaurant_id=?1 ORDER BY service_from DESC LIMIT 100").bind(row.id).all();
  return {...serviceState(row,billingDay(now)),today:billingDay(now),payments:payments.results||[]};
}
// One INSERT ... SELECT validates the observed plan and latest paid period.
// Retries use the same UUID; concurrent different requests cannot double-extend.
export async function recordPayment(env,slug,body,now=new Date()){
  if(env.MARKET==="TR")return {error:"turkish_billing_pending",status:409};
  const id=body?.id,kind=body?.kind;
  if(typeof id!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)||!["connection","renewal"].includes(kind))return {error:"invalid_payment",status:422};
  const row=await env.DB.prepare(restaurantRows+" WHERE r.slug=?1 LIMIT 1").bind(slug).first();
  if(!row)return {error:"restaurant_not_found",status:404};
  const old=await env.DB.prepare("SELECT id,restaurant_id,kind,plan_key,amount_rub FROM restaurant_payments WHERE id=?1").bind(id).first();
  if(old){
    if(old.restaurant_id!==row.id||old.kind!==kind||old.plan_key!==body.expected_plan||old.amount_rub!==body.expected_amount_rub)return {error:"payment_id_conflict",status:409};
    return {data:await restaurantBilling(env,slug,now)};
  }
  const price=priceFor(billingKey(row),row.offer_version),until=row.service_until||null;
  if(!price||price.monthly===0||row.slug==="cartel"||row.is_active!==1)return {error:"billing_not_available",status:409};
  if(body.expected_plan!==row.plan_key||body.expected_until!==until||body.expected_amount_rub!==(kind==="connection"?price.connection:price.monthly))return {error:"billing_changed",status:409};
  if((row.offer_version===3&&kind==="connection")||(row.offer_version!==3&&((kind==="connection"&&until)||(kind==="renewal"&&!until))))return {error:"invalid_payment_sequence",status:409};
  const today=billingDay(now),from=until&&until>today?until:today,to=addMonth(from);
  const amount=kind==="connection"?price.connection:price.monthly;
  const result=await env.DB.prepare(`INSERT OR IGNORE INTO restaurant_payments(id,restaurant_id,kind,plan_key,amount_rub,paid_on,service_from,service_until)
    SELECT ?1,r.id,?2,?3,?4,?5,?6,?7 FROM restaurants r WHERE r.id=?8 AND r.is_active=1 AND r.plan_key=?3 AND r.offer_version=?10
    AND (SELECT MAX(p.service_until) FROM restaurant_payments p WHERE p.restaurant_id=r.id) IS ?9`).bind(id,kind,row.plan_key,amount,today,from,to,row.id,until,row.offer_version).run();
  if(result.meta?.changes!==1){
    const retry=await env.DB.prepare("SELECT restaurant_id,kind,plan_key,amount_rub FROM restaurant_payments WHERE id=?1").bind(id).first();
    if(!retry||retry.restaurant_id!==row.id||retry.kind!==kind||retry.plan_key!==row.plan_key||retry.amount_rub!==amount)return {error:"billing_changed",status:409};
  }
  return {data:await restaurantBilling(env,slug,now)};
}
