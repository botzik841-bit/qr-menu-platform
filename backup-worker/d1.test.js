import test from "node:test";
import assert from "node:assert/strict";
import { requestD1Export, downloadAndStoreD1Export } from "./d1-index.js";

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

const env = {
  D1_EXPORT_TOKEN: "test-token",
  CLOUDFLARE_ACCOUNT_ID: "test-account",
  D1_DATABASE_ID: "00000000-0000-0000-0000-000000000001"
};

test("D1 export request authenticates and returns a polling bookmark", async () => {
  let request;
  const result = await requestD1Export(env, { output_format: "polling" }, async (url, init) => {
    request = { url, init };
    return Response.json({ success: true, result: { status: "running", at_bookmark: "bookmark-123" } });
  });
  assert.equal(result.at_bookmark, "bookmark-123");
  assert.equal(request.init.headers.authorization, "Bearer test-token");
  assert.equal(JSON.parse(request.init.body).output_format, "polling");
});

test("D1 export request rejects API errors", async () => {
  await assert.rejects(
    requestD1Export(env, {}, async () => Response.json({
      success: false,
      errors: [{ message: "permission denied" }]
    }, { status: 403 })),
    /permission denied/
  );
});

test("D1 export request rejects an export job error", async () => {
  await assert.rejects(
    requestD1Export(env, {}, async () => Response.json({
      success: true,
      result: { status: "error", error: "export unavailable" }
    })),
    /export unavailable/
  );
});

test("D1 SQL export is streamed to R2 and verified with a manifest", async () => {
  const bucket = mockBucket();
  const sql = "CREATE TABLE example (id INTEGER);";
  const manifest = await downloadAndStoreD1Export(
    { ...env, D1_BACKUPS: bucket },
    "https://download.example/backup.sql",
    { timestamp: new Date("2026-12-06T00:30:00.000Z"), instanceId: "workflow-123" },
    async () => new Response(sql)
  );
  assert.equal(manifest.size, new TextEncoder().encode(sql).length);
  assert.equal(bucket.objects.get(manifest.key).body, sql);
  assert.equal(JSON.parse(bucket.objects.get(`${manifest.key}.json`).body).workflowInstanceId, "workflow-123");
  assert.equal(bucket.objects.get(manifest.key).options.httpMetadata.contentType, "application/sql");
});

test("D1 export download rejects invalid URLs and empty R2 storage", async () => {
  await assert.rejects(
    downloadAndStoreD1Export({ ...env, D1_BACKUPS: mockBucket() }, "http://bad.example/file.sql", {
      timestamp: new Date(), instanceId: "id"
    }),
    /invalid/
  );
  const bucket = mockBucket();
  await assert.rejects(
    downloadAndStoreD1Export({ ...env, D1_BACKUPS: bucket }, "https://download.example/empty.sql", {
      timestamp: new Date(), instanceId: "id"
    }, async () => new Response("")),
    /not found or is empty/
  );
});
