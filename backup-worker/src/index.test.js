import test from "node:test";
import assert from "node:assert/strict";
import { runBackup } from "./index.js";

function makeObject(key, body = "image-bytes") {
  const bytes = new TextEncoder().encode(body);
  return {
    key,
    size: bytes.length,
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(bytes);
        controller.close();
      },
    }),
    httpMetadata: { contentType: "image/webp" },
    customMetadata: { tenant: "cartel" },
  };
}

function makeBucket(objects, options = {}) {
  const stored = new Map();
  for (const object of objects) stored.set(object.key, { size: object.size, object });
  let listCalls = 0;
  return {
    stored,
    async list({ cursor, limit, prefix } = {}) {
      listCalls += 1;
      const all = [...stored.entries()]
        .filter(([key]) => !prefix || key.startsWith(prefix))
        .map(([key, value]) => ({ key, size: value.size }));
      const offset = cursor ? Number(cursor) : 0;
      const page = all.slice(offset, offset + (options.pageSize ?? limit ?? 1000));
      const next = offset + page.length;
      return {
        objects: page,
        truncated: next < all.length,
        cursor: next < all.length ? String(next) : undefined,
      };
    },
    async get(key) {
      const entry = stored.get(key);
      if (!entry) return null;
      if (entry.object) return entry.object;
      const raw = entry.body;
      return {
        key, size: entry.size, body: raw,
        httpMetadata: entry.metadata?.httpMetadata,
        customMetadata: entry.metadata?.customMetadata,
      };
    },
    async put(key, body, metadata) {
      if (typeof body === "string") {
        stored.set(key, { size: new TextEncoder().encode(body).length, body, metadata });
      } else {
        const chunks = [];
        const reader = body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
        }
        const bytes = new Uint8Array(chunks.reduce((n, chunk) => n + chunk.length, 0));
        let offset = 0;
        for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
        stored.set(key, {
          size: bytes.length,
          body: new ReadableStream({ start(controller) { controller.enqueue(bytes); controller.close(); } }),
          metadata,
        });
      }
    },
    async delete(keys) {
      for (const key of Array.isArray(keys) ? keys : [keys]) stored.delete(key);
    },
    get listCalls() { return listCalls; },
  };
}

test("copies all objects, preserves metadata, writes a manifest and reports size", async () => {
  const source = makeBucket([
    makeObject("restaurants/a/dish-1.webp"),
    makeObject("restaurants/b/dish-2.webp"),
  ]);
  const backup = makeBucket([]);
  const result = await runBackup(
    { SOURCE_MEDIA: source, BACKUP_MEDIA: backup },
    Date.parse("2026-12-06T03:00:00.000Z"),
  );

  const prefix = "snapshots/media/2026-12-06T03-00-00-000Z/";
  assert.equal(result.ok, true);
  assert.equal(result.objectsCopied, 2);
  assert.equal(result.retainedSnapshots, 1);
  assert.equal(backup.stored.has(prefix + "restaurants/a/dish-1.webp"), true);
  const saved = backup.stored.get(prefix + "restaurants/a/dish-1.webp");
  assert.deepEqual(saved.metadata.httpMetadata, { contentType: "image/webp" });
  assert.deepEqual(saved.metadata.customMetadata, { tenant: "cartel" });
  assert.equal(backup.stored.has(prefix + "_snapshot.json"), true);
  const manifest = JSON.parse(backup.stored.get(prefix + "_snapshot.json").body);
  assert.equal(manifest.objects, 2);
  assert.equal(manifest.totalBytes, 22);
});

test("continues through paginated source listings", async () => {
  const source = makeBucket(
    [makeObject("a"), makeObject("b"), makeObject("c")],
    { pageSize: 2 },
  );
  const backup = makeBucket([]);
  const result = await runBackup(
    { SOURCE_MEDIA: source, BACKUP_MEDIA: backup },
    Date.parse("2026-12-06T03:00:00.000Z"),
  );

  assert.equal(result.objectsCopied, 3);
  assert.equal(backup.stored.size, 4); // three objects plus manifest
});

test("rejects missing or identical bucket bindings", async () => {
  await assert.rejects(runBackup({}, Date.now()), /Missing SOURCE_MEDIA or BACKUP_MEDIA/);
  const bucket = makeBucket([]);
  await assert.rejects(
    runBackup({ SOURCE_MEDIA: bucket, BACKUP_MEDIA: bucket }, Date.now()),
    /must be different buckets/,
  );
});

test("fails the run if a source object cannot be read", async () => {
  const source = makeBucket([{ key: "missing.webp", size: 1 }]);
  source.get = async () => null;
  const backup = makeBucket([]);
  await assert.rejects(
    runBackup(
      { SOURCE_MEDIA: source, BACKUP_MEDIA: backup },
      Date.parse("2026-12-06T03:00:00.000Z"),
    ),
    /Source object disappeared/,
  );
});

test("retains the six newest snapshots and removes older generations", async () => {
  const source = makeBucket([makeObject("current.webp")]);
  const backup = makeBucket([]);
  const d1BackupKey = "snapshots/d1/production.sql";
  backup.stored.set(d1BackupKey, { size: 4, body: "data" });
  for (let day = 1; day <= 7; day += 1) {
    const prefix = `snapshots/media/2026-11-${String(day).padStart(2, "0")}T00-00-00-000Z/`;
    backup.stored.set(prefix + "old.webp", { size: 1, body: "x" });
  }
  const result = await runBackup(
    { SOURCE_MEDIA: source, BACKUP_MEDIA: backup },
    Date.parse("2026-12-06T03:00:00.000Z"),
  );
  const prefixes = new Set([...backup.stored.keys()].filter((key) => key.startsWith("snapshots/media/")).map((key) => key.split("/").slice(0, 3).join("/")));
  assert.equal(prefixes.size, 6);
  assert.equal(backup.stored.has("snapshots/media/2026-11-01T00-00-00-000Z/old.webp"), false);
  assert.equal(backup.stored.has(result.prefix + "_snapshot.json"), true);
  assert.equal(backup.stored.has(d1BackupKey), true, "R2 media retention must not touch D1 SQL backups");
});

test("does not prune previous backups when snapshot verification fails", async () => {
  const source = makeBucket([makeObject("dish.webp")]);
  const backup = makeBucket([]);
  backup.put = async () => {}; // simulate failed/incomplete persistence
  const oldKey = "snapshots/media/2026-11-01T00-00-00-000Z/old.webp";
  backup.stored.set(oldKey, { size: 3, body: "old" });
  await assert.rejects(
    runBackup(
      { SOURCE_MEDIA: source, BACKUP_MEDIA: backup },
      Date.parse("2026-12-06T03:00:00.000Z"),
    ),
    /Snapshot verification failed/,
  );
  assert.equal(backup.stored.has(oldKey), true);
});
