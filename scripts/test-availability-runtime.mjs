import { build } from "esbuild";
import * as runtime from "miniflare";
import assert from "node:assert/strict";

// The real HTTP targets are checked separately in the deployment workflow.
// Inject deterministic responses here to test the actual scheduled handler
// without depending on availability of any external service during CI.
const fixture=`
const nativeFetch=globalThis.fetch;
globalThis.fetch=async function(url,options){
 const u=new URL(url);
 if(options.method!=="GET"&&options.method!=="HEAD")throw Error("Unexpected write");
 if(u.pathname==="/api/health")return Response.json({ok:true,database:"connected",media:"configured"});
 if(u.pathname.startsWith("/api/public/"))return Response.json({restaurant:{template_key:"minimal"},sections:[{items:[["Soup",250,null,null,null,"/media/preview-minimal-48933665808/abc123"]]}]});
 if(u.pathname==="/preview-minimal-48933665808")return new Response('<main id="content"></main>');
 if(u.pathname==="/media/preview-minimal-48933665808/abc123"&&options.method==="HEAD")return new Response(null,{headers:{"content-type":"image/png"}});
 throw Error("Unexpected URL "+u.pathname);
};
`;
const bundle=await build({entryPoints:["src/availability-monitor-worker.js"],bundle:true,write:false,format:"esm",platform:"browser",banner:{js:fixture}});
const legacy={modules:[{type:"ESModule",path:"monitor.mjs",contents:bundle.outputFiles[0].text}],compatibilityDate:"2026-12-06"};
const options=typeof runtime.convertV4MiniflareOptions==="function"?await runtime.convertV4MiniflareOptions(legacy):legacy;
const mf=new runtime.Miniflare(options);
try {
 const worker=await mf.getWorker();
 const result=await worker.scheduled({cron:"7,22,37,52 * * * *"});
 console.log("Scheduled runtime result:",JSON.stringify(result));
 // No Turkish deployment target is authorized: the actual scheduled handler must fail closed.
 assert.equal(result.outcome,"exception");
 const http=await mf.dispatchFetch("http://localhost/");
 assert.equal(http.status,404);
} finally {await mf.dispose();}
