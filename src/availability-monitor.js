import {checkAvailability} from "./availability.js";

const PREVIEW_ORIGIN="https://dev-qr-menu-platform.botzik841.workers.dev";
const PRODUCTION_ORIGIN="https://qr-menu-platform-prod.botzik841.workers.dev";
// Only a disposable, already verified demo is used. Keep this demo while
// monitoring depends on it. No login, POST, payment or analytics requests.
export const PREVIEW_SLUG="preview-minimal-48933665808";
export const MONITOR_CRON="7,22,37,52 * * * *";

async function productionHealth(fetcher){
  const start=Date.now();
  const response=await fetcher(PRODUCTION_ORIGIN+"/api/health",{method:"GET",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw Error("Production health HTTP "+response.status);
  const body=await response.json();
  if(body.ok!==true||body.database!=="connected"||body.media!=="configured")throw Error("Production health unavailable");
  return {ok:true,healthChecked:true,photoChecked:false,ms:Date.now()-start};
}
export async function runMonitor({fetcher=fetch,scheduledTime=Date.now(),logger=console}={}){
  // Both targets are checked even if one is unavailable.
  const results=await Promise.allSettled([
    checkAvailability({base:PREVIEW_ORIGIN,slug:PREVIEW_SLUG,expectedTemplate:"minimal",requirePhoto:true,fetcher}),
    productionHealth(fetcher)
  ]);
  const targets=["preview","production-health-only"];
  const report={event:"qr_menu_availability",scheduledAt:new Date(scheduledTime).toISOString(),ok:results.every(result=>result.status==="fulfilled"),targets:results.map((result,index)=>result.status==="fulfilled"?{target:targets[index],...result.value}:{target:targets[index],ok:false,error:String(result.reason?.message||"probe failed").slice(0,200)})};
  if(report.ok)logger.log(JSON.stringify(report));
  else logger.error(JSON.stringify(report));
  return report;
}
export default {
  async fetch(){return new Response("Not found",{status:404,headers:{"cache-control":"no-store"}});},
  async scheduled(controller){
    const report=await runMonitor({scheduledTime:controller.scheduledTime});
    if(!report.ok)throw Error("QR Menu availability probe failed; see structured monitor log");
  }
};
