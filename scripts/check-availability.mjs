import { checkAvailability } from "../src/availability.js";
export { checkAvailability };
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
