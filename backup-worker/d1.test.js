import test from "node:test";
import assert from "node:assert/strict";
import { runD1Backup } from "./d1-index.js";

function mockBucket() {
  const objects = new Map();
  return {
    objects,
    async put(key, value, options = {}) {
      const body = typeof value === "string" ? value : await new Response(value).text();
      objects.set(key, { body, options, size: new TextEncoder().encode(body).length });
    },
    async head(key) {
      const item = objects.get(key);
      return item ? { size: item.size } : null;
    }
  };
}

function baseEnv(bucket) {
  return {
    D1_EXPORT_TOKEN: "test-token",
    CLOUDFLARE_ACCOUNT_ID: "test-account",
    D1_DATABASE_ID: "00000000-0000-0000-0000-000000000001",
    D1_BACKUPS: bucket
  };
}

test("D1 backup downloads a completed export, stores SQL and a manifest", async () => {
  const bucket = mockBucket();
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith("/export")) {
      return Response.json({
        success: true,
        result: {
          status: "complete",
          at_bookmark: "bookmark-123",
          result: { signed_url: "https://download.example/backup.sql" }
        }
      });
    }
    return new Response("CREATE TABLE example (id INTEGER);");
  };

  const result = await runD1Backup(
    baseEnv(bucket),
    fetchImpl,
    async () => {},
    () => new Date("2026-12-06T00:30:00.000Z")
  );

  assert.equal(result.size, 35);
  assert.equal(bucket.objects.get(result.key).body, "CREATE TABLE example (id INTEGER);");
  assert.equal(JSON.parse(bucket.objects.get(`${result.key}.json`).body).atBookmark, "bookmark-123");
  assert.equal(calls.length, 2);
  assert.equal(calls[0].init.headers.authorization, "Bearer test-token");
});

test("D1 backup polls using the returned bookmark until export completes", async () => {
  const bucket = mockBucket();
  const requests = [];
  let waits = 0;
  const fetchImpl = async (url, init) => {
    if (url.endsWith("/export")) {
      const body = JSON.parse(init.body);
      requests.push(body);
      if (requests.length === 1) {
        return Response.json({ success: true, result: { status: "running", at_bookmark: "bookmark-1" } });
      }
      return Response.json({
        success: true,
        result: { status: "complete", at_bookmark: "bookmark-1", result: { signed_url: "https://download.example/backup.sql" } }
      });
    }
    return new Response("SQL");
  };

  const result = await runD1Backup(baseEnv(bucket), fetchImpl, async () => { waits++; }, () => new Date("2026-12-06T00:30:00.000Z"));
  assert.equal(waits, 1);
  assert.equal(requests[1].current_bookmark, "bookmark-1");
  assert.equal(result.size, 3);
});

test("D1 backup refuses an export API error and does not write to R2", async () => {
  const bucket = mockBucket();
  const fetchImpl = async () => Response.json({
    success: true,
    result: { status: "error", error: "export unavailable" }
  });

  await assert.rejects(
    runD1Backup(baseEnv(bucket), fetchImpl, async () => {}, () => new Date()),
    /export unavailable/
  );
  assert.equal(bucket.objects.size, 0);
});

test("D1 backup fails closed when required configuration is missing", async () => {
  await assert.rejects(
    runD1Backup({}),
    /configuration is incomplete/
  );
});
