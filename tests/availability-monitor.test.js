import test from "node:test";
import assert from "node:assert/strict";
import worker,{runMonitor,PREVIEW_SLUG} from "../src/availability-monitor.js";
test("Turkey monitor refuses to contact any remote host until configured",async()=>{
 let calls=0;
 await assert.rejects(runMonitor({fetcher:async()=>{calls++;throw Error("unexpected fetch")}}),/not configured/);
 assert.equal(PREVIEW_SLUG,null);
 assert.equal(calls,0);
 assert.equal((await worker.fetch()).status,404);
});
