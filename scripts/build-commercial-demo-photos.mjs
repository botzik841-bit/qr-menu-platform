import {mkdir,writeFile} from "node:fs/promises";
import {commercialPhotos} from "../src/commercial-demo.js";
const dir=new URL("../public/commercial-demo-photos/",import.meta.url);
await mkdir(dir,{recursive:true});
for(const [i,url] of commercialPhotos.entries()){
 const response=await fetch(url,{signal:AbortSignal.timeout(25000)});
 if(!response.ok||!response.headers.get("content-type")?.startsWith("image/jpeg"))throw Error("Demo photo "+(i+1)+" unavailable or not JPEG");
 const bytes=new Uint8Array(await response.arrayBuffer());
 if(bytes.length<1000||bytes.length>5*1024*1024||bytes[0]!==255||bytes[1]!==216)throw Error("Invalid demo photo "+(i+1));
 await writeFile(new URL("dish-"+(i+1)+".jpg",dir),bytes);
}
console.log("Six commercial demo photos prepared for same-origin asset delivery");
