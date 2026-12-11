import { BodyTooLarge, readBoundedText, readBoundedBytes } from "./request-body.js";
const levels = new Set(["off","basic","advanced"]);
export const analyticsLevel = value => levels.has(value) ? value : "off";
const response = (data,status=200) => Response.json(data,{status,headers:{"cache-control":"no-store"}});
const empty = () => new Response(null,{status:204,headers:{"cache-control":"no-store"}});
const subjectPattern = /^[a-zA-Z0-9_-]{1,64}$/;

function calendar(now, timezone) {
  const formatter = new Intl.DateTimeFormat("en-CA",{timeZone:timezone,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",hourCycle:"h23"});
  const p = Object.fromEntries(formatter.formatToParts(now).map(({type,value})=>[type,value]));
  return {day:p.year+"-"+p.month+"-"+p.day,hour:Number(p.hour)};
}
function zoneFor(value) {
  try { new Intl.DateTimeFormat("en",{timeZone:value}); return value || "UTC"; }
  catch { return "UTC"; }
}
function dayOffset(day, offset) {
  const date=new Date(day+"T12:00:00Z");
  date.setUTCDate(date.getUTCDate()+offset);
  return date.toISOString().slice(0,10);
}

async function smallJson(request) {
  if (!/^application\/json(?:;|$)/i.test(request.headers.get("content-type")||"")) throw Error("type");
  return JSON.parse(await readBoundedText(request,1024));
}

// These are approximate public interactions, not unique visitors or sales.
// No IP address, cookie, user identifier, user agent, or raw event is stored.
export async function recordMenuEvent(request, env, slug, now=new Date()) {
  if(request.method!=="POST")return response({error:"method_not_allowed"},405);
  if(!/^[a-z0-9][a-z0-9-]{0,46}[a-z0-9]$/.test(slug)||slug==="cartel")return empty();
  const origin=new URL(request.url).origin;
  if(request.headers.get("origin")!==origin)return response({error:"origin_not_allowed"},403);
  const site=request.headers.get("sec-fetch-site");
  if(site&&site!=="same-origin")return response({error:"origin_not_allowed"},403);
  const referer=request.headers.get("referer");
  if(referer){
    try{const url=new URL(referer);if(url.origin!==origin||url.pathname!=="/"+slug)return response({error:"origin_not_allowed"},403);}
    catch{return response({error:"origin_not_allowed"},403);}
  }
  let event;
  try{event=await smallJson(request);}catch{return response({error:"invalid_event"},400);}
  if(!event||typeof event!=="object"||Array.isArray(event)||!["view","category","cart_add"].includes(event.kind))return response({error:"invalid_event"},422);
  const kind=event.kind,subject=kind==="view"?"":event.subject_id;
  if(kind!=="view"&&(typeof subject!=="string"||!subjectPattern.test(subject)))return response({error:"invalid_event"},422);
  // Cloudflare edge counters are approximate per location. The IP is used
  // only as a transient rate-limit key, never written to our database.
  const limiter=kind==="view"?env.ANALYTICS_VIEW_LIMITER:env.ANALYTICS_ACTION_LIMITER;
  if(!limiter||typeof limiter.limit!=="function")return response({error:"analytics_unavailable"},503);
  try{
    const ip=request.headers.get("cf-connecting-ip")||"unknown";
    if(!(await limiter.limit({key:ip}))?.success)return new Response(null,{status:429,headers:{"cache-control":"no-store","retry-after":"60"}});
  }catch{return response({error:"analytics_unavailable"},503);}
  if(!env.DB)return empty();
  try {
    const restaurant=await env.DB.prepare("SELECT id, timezone, analytics_level, cart_enabled FROM restaurants WHERE slug = ?1 AND is_active = 1 LIMIT 1").bind(slug).first();
    if(!restaurant||analyticsLevel(restaurant.analytics_level)==="off")return empty();
    if(kind!=="view"&&restaurant.analytics_level!=="advanced")return empty();
    if(kind==="cart_add"&&restaurant.cart_enabled!==1)return empty();
    const {day,hour}=calendar(now,zoneFor(restaurant.timezone));
    // INSERT...SELECT validates current feature access and the public subject,
    // so arbitrary IDs cannot create rows and tenant permissions remain scoped.
    let condition="r.analytics_level IN ('basic','advanced')";
    if(kind==="category")condition="r.analytics_level = 'advanced' AND EXISTS (SELECT 1 FROM categories c WHERE c.restaurant_id = r.id AND c.id = ?4 AND c.is_visible = 1)";
    if(kind==="cart_add")condition="r.analytics_level = 'advanced' AND r.cart_enabled = 1 AND EXISTS (SELECT 1 FROM dishes d JOIN categories c ON c.restaurant_id = d.restaurant_id AND c.id = d.category_id WHERE d.restaurant_id = r.id AND d.id = ?4 AND d.is_available = 1 AND c.is_visible = 1)";
    const sql="INSERT INTO menu_analytics (restaurant_id,day,hour,kind,subject_id,count) SELECT r.id,?1,?2,?3,?4,1 FROM restaurants r WHERE r.id = ?5 AND r.is_active = 1 AND "+condition+" ON CONFLICT(restaurant_id,day,hour,kind,subject_id) DO UPDATE SET count = MIN(menu_analytics.count + 1,1000000)";
    await env.DB.prepare(sql).bind(day,kind==="view"?hour:-1,kind,subject,restaurant.id).run();
  } catch {
    // Statistics must never interfere with the menu or expose database details.
    return response({error:"analytics_unavailable"},503);
  }
  return empty();
}

export async function readMenuAnalytics(env,restaurant,days,now=new Date()) {
  const level=analyticsLevel(restaurant.analytics_level);
  if(level==="off")return {level};
  const timezone=zoneFor(restaurant.timezone);
  const today=calendar(now,timezone).day;
  const start=dayOffset(today,1-days);
  const previousStart=dayOffset(start,-days);
  const dates=Array.from({length:days},(_,i)=>({day:dayOffset(start,i),count:0}));
  const hours=Array.from({length:24},(_,hour)=>({hour,count:0}));
  const byDay=new Map(dates.map(row=>[row.day,row]));
  let total=0,previousTotal=0;
  const views=await env.DB.prepare("SELECT day,hour,count FROM menu_analytics WHERE restaurant_id = ?1 AND day >= ?2 AND day <= ?3 AND kind = 'view' AND subject_id = '' ORDER BY day,hour").bind(restaurant.id,level==="advanced"?previousStart:start,today).all();
  for(const row of views.results||[]){
    const count=Number(row.count)||0;
    if(row.day<start){previousTotal+=count;continue;}
    if(!byDay.has(row.day)||!hours[row.hour])continue;
    byDay.get(row.day).count+=count;hours[row.hour].count+=count;total+=count;
  }
  const result={level,timezone,days,total,daily:dates,hourly:hours};
  if(level==="advanced"){
    const categories=await env.DB.prepare("SELECT a.subject_id AS id,COALESCE(c.title,'Удалённая категория') AS name,SUM(a.count) AS count FROM menu_analytics a LEFT JOIN categories c ON c.restaurant_id = a.restaurant_id AND c.id = a.subject_id WHERE a.restaurant_id = ?1 AND a.day >= ?2 AND a.day <= ?3 AND a.kind = 'category' GROUP BY a.subject_id,c.title ORDER BY count DESC,a.subject_id LIMIT 10").bind(restaurant.id,start,today).all();
    const dishes=await env.DB.prepare("SELECT a.subject_id AS id,COALESCE(d.name,'Удалённое блюдо') AS name,SUM(a.count) AS count FROM menu_analytics a LEFT JOIN dishes d ON d.restaurant_id = a.restaurant_id AND d.id = a.subject_id WHERE a.restaurant_id = ?1 AND a.day >= ?2 AND a.day <= ?3 AND a.kind = 'cart_add' GROUP BY a.subject_id,d.name ORDER BY count DESC,a.subject_id LIMIT 10").bind(restaurant.id,start,today).all();
    result.previous_total=previousTotal;result.categories=categories.results||[];result.cart_additions=dishes.results||[];
  }
  return result;
}
