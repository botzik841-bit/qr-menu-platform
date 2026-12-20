import {checkAvailability} from "../src/availability.js";
export {checkAvailability};
if(process.argv[1]&&import.meta.url===new URL("file:"+process.argv[1]).href){
 const slug=process.argv[2];
 if(!slug)throw Error("Provide a disposable local restaurant slug");
 console.log(await checkAvailability({base:"http://127.0.0.1:8787",slug}));
}
