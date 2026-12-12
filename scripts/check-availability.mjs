// Read-only external probes, no credentials, no analytics events or data writes.
// Reusable from CI or a future independent uptime scheduler.
export async function checkAvailability({base,slug,expectedTemplate=null,requirePhoto=false,fetcher=fetch}){
  const origin=new URL(base).origin;
  if(!/^[a-z0-9-]{1,48}$/.test(slug))throw Error("Invalid health-check slug");
  const checks=[];
  async function probe(path,method="GET"){
    const url=new URL(path,origin);
    if(url.origin!==origin)throw Error("Cross-origin probe rejected");
    const start=Date.now();
    const response=await fetcher(url.href,{method,redirect:"error",cache:"no-store",signal:AbortSignal.timeout(15000)});
    if(!response.ok)throw Error(method+" "+url.pathname+" returned HTTP "+response.status);
    checks.push({path:url.pathname,method,status:response.status,ms:Date.now()-start});
    return response;
  }
  const health=await (await probe("/api/health")).json();
  if(!health.ok||health.database!=="connected"||health.media!=="configured")throw Error("Database or media binding unavailable");
  const menu=await (await probe("/api/public/"+slug+"/menu")).json();
  if(!menu.restaurant||!Array.isArray(menu.sections))throw Error("Invalid public menu");
  if(expectedTemplate&&menu.restaurant.template_key!==expectedTemplate)throw Error("Unexpected public template");
  const items=menu.sections.flatMap(section=>Array.isArray(section.items)?section.items:[]);
  if(!items.length)throw Error("Reference menu has no dishes");
  const page=await (await probe("/"+slug)).text();
  if(!page.includes('id="content"')&&!page.includes('id="categories"'))throw Error("Public menu markup missing");
  const image=items.map(item=>item[5]).find(path=>typeof path==="string"&&path.startsWith("/media/"+slug+"/")&&/^\/media\/[a-z0-9-]+\/[a-zA-Z0-9_-]+$/.test(path));
  if(requirePhoto&&!image)throw Error("Reference menu has no local photo");
  if(image){
    const result=await probe(image,"HEAD");
    if(!/^image\/(png|jpeg|webp)$/i.test(result.headers.get("content-type")||""))throw Error("Invalid reference photo MIME");
  }
  return {ok:true,checks,photoChecked:Boolean(image),dishCount:items.length};
}
async function main(){
 const target=process.argv[2],run=process.argv[3];
 const targets={preview:"https://dev-qr-menu-platform.botzik841.workers.dev",production:"https://qr-menu-platform-prod.botzik841.workers.dev"};
 if(!Object.hasOwn(targets,target))throw Error("Choose preview or production");
 if(run!==undefined&&(target!=="preview"||!/^\d{1,20}$/.test(run)))throw Error("Invalid Preview demo run");
 const slug=run?"preview-minimal-"+run:target==="preview"?"test-rest":"cartel";
 const result=await checkAvailability({base:targets[target],slug,expectedTemplate:run?"minimal":null,requirePhoto:Boolean(run)});
 console.log(JSON.stringify({target,slug,...result}));
}
if(process.argv[1]&&import.meta.url===new URL("file:"+process.argv[1]).href){
 main().catch(error=>{console.error("Availability check failed:",error.message);process.exitCode=1;});
}
