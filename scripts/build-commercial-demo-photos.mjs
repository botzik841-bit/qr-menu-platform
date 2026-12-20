import {readFile} from "node:fs/promises";
for(let i=1;i<=6;i++){
  const data=await readFile(new URL("../public/commercial-demo-photos/dish-"+i+".jpg",import.meta.url));
  if(data.length<4||data[0]!==0xff||data[1]!==0xd8)throw Error("Missing or invalid local demo photo "+i);
}
console.log("Checked six bundled demo photos; no network required.");
