import test from "node:test";
import assert from "node:assert/strict";
import {
  requestD1Export,
  downloadAndStoreD1Export,
  runD1BackupWorkflow,
  startScheduledD1Backup
} from "./d1-index.js";

function mockBucket() {
  const objects = new Map();
  return {
    objects,
    async put(key, value, options = {}) {
      const body = typeof value === "string" ? value : await new Response(value).text();
      objects.set(key, { body, options, size: new TextEncoder().encode(body).length, etag: "mock-etag" });
    },
    async head(key) {
      const item = objects.get(key);
      return item ? { size: item.size, etag: item.etag } : null;
    }
  };
}

const env = {
  D1_EXPORT_TOKEN: "test-token",
  CLOUDFLARE_ACCOUNT_ID: "test-account",
  D1_DATABASE_ID: "00000000-0000-0000-0000-000000000001"
};

const makeStep = () => ({
  async do(_name, callback) { return callback(); },
  async sleep() {}
});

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
  assert.equal(manifest.etag, "mock-etag");
  assert.equal(bucket.objects.get(manifest.key).body, sql);
  assert.equal(JSON.parse(bucket.objects.get(`${manifest.key}.json`).body).workflowInstanceId, "workflow-123");
  assert.equal(bucket.objects.get(manifest.key).options.httpMetadata.contentType, "application/sql");
});

test("D1 workflow reads the nested result.signed_url from the Cloudflare API response and polls until complete", async () => {
  const bucket = mockBucket();
  const requests = [];
  const fetchImpl = async (url, init = {}) => {
    requests.push({ url, init });
    if (url === "https://api.cloudflare.com/client/v4/accounts/test-account/d1/database/00000000-0000-0000-0000-000000000001/export") {
      const body = JSON.parse(init.body);
      if (!body.current_bookmark) {
        return Response.json({ success: true, result: { status: "running", at_bookmark: "bookmark-123" } });
      }
      return Response.json({ success: true, result: { status: "complete", result: { signed_url: "https://download.example/snapshot.sql", filename: "snapshot.sql" } } });
    }
    if (url === "https://download.example/snapshot.sql") return new Response("CREATE TABLE dishes (id INTEGER);");
    throw new Error("Unexpected fetch URL");
  };

  const manifest = await runD1BackupWorkflow(
    { ...env, D1_BACKUPS: bucket },
    { timestamp: "2026-12-07T00:30:00.000Z", instanceId: "workflow-run-123" },
    makeStep(),
    fetchImpl
  );
  assert.equal(requests.length, 3);
  assert.equal(manifest.databaseId, env.D1_DATABASE_ID);
  assert.match(manifest.key, /workflow-run-123\.sql$/);
  assert.equal(bucket.objects.get(manifest.key).body, "CREATE TABLE dishes (id INTEGER);");
});

test("D1 workflow supports an export completed in the initial response", async () => {
  const bucket = mockBucket();
  const fetchImpl = async (url) => {
    if (url === "https://download.example/snapshot.sql") return new Response("CREATE TABLE categories (id INTEGER);");
    return Response.json({ success: true, result: { status: "complete", result: { signed_url: "https://download.example/snapshot.sql", filename: "snapshot.sql" } } });
  };
  const manifest = await runD1BackupWorkflow(
    { ...env, D1_BACKUPS: bucket },
    { timestamp: "2026-12-07T00:30:00.000Z", instanceId: "workflow-initial-complete" },
    makeStep(),
    fetchImpl
  );
  assert.equal(manifest.size, "CREATE TABLE categories (id INTEGER);".length);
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


test("monthly Cron Trigger starts one idempotent D1 backup Workflow instance", async () => {
  const calls = [];
  const env = {
    D1_BACKUP_WORKFLOW: {
      async create(options) {
        calls.push(options);
        return { id: options.id };
      }
    }
  };
  const result = await startScheduledD1Backup(env, { scheduledTime: 1798765200000 });
  assert.deepEqual(result, { created: true, id: "d1-backup-1798765200000" });
  assert.deepEqual(calls, [{ id: "d1-backup-1798765200000" }]);
});

test("monthly Cron Trigger treats an already-created instance as an idempotent retry", async () => {
  const env = {
    D1_BACKUP_WORKFLOW: {
      async create() {
        throw new Error("An instance with this ID already exists (instance.already_exists)");
      }
    }
  };
  const result = await startScheduledD1Backup(env, { scheduledTime: 1798765200000 });
  assert.deepEqual(result, { created: false, id: "d1-backup-1798765200000" });
});

test("monthly Cron Trigger rejects missing bindings and invalid scheduled times", async () => {
  await assert.rejects(startScheduledD1Backup({}, { scheduledTime: 1798765200000 }), /binding is unavailable/);
  await assert.rejects(
    startScheduledD1Backup({ D1_BACKUP_WORKFLOW: { create: async () => ({ id: "unused" }) } }, { scheduledTime: 0 }),
    /scheduled time is invalid/
  );
});
