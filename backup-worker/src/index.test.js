import test from "node:test";
import assert from "node:assert/strict";
import { runBackup } from "./index.js";

function makeObject(key, body = "image-bytes") {
  return {
    key,
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(body));
        controller.close();
      },
    }),
    httpMetadata: { contentType: "image/webp" },
    customMetadata: { tenant: "cartel" },
  };
}

function makeBucket(objects, options = {}) {
  const stored = new Map();
  let listCalls = 0;
  return {
    stored,
    async list({ cursor, limit }) {
      listCalls += 1;
      const offset = cursor ? Number(cursor) : 0;
      const page = objects.slice(offset, offset + (options.pageSize ?? limit));
      const next = offset + page.length;
      return {
        objects: page,
        truncated: next < objects.length,
        cursor: next < objects.length ? String(next) : undefined,
      };
    },
    async get(key) {
      return objects.find((object) => object.key === key) ?? null;
    },
    async put(key, body, metadata) {
      stored.set(key, { body, metadata });
    },
    get listCalls() {
      return listCalls;
    },
  };
}

test("copies every source object into a dated snapshot and preserves metadata", async () => {
  const source = makeBucket([
    makeObject("restaurants/a/dish-1.webp"),
    makeObject("restaurants/b/dish-2.webp"),
  ]);
  const backup = makeBucket([]);
  const result = await runBackup(
    { SOURCE_MEDIA: source, BACKUP_MEDIA: backup },
    Date.parse("2026-12-06T03:00:00.000Z"),
  );

  assert.equal(result.ok, true);
  assert.equal(result.objectsCopied, 2);
  assert.equal(
    backup.stored.has("snapshots/2026-12-06T03-00-00-000Z/restaurants/a/dish-1.webp"),
    true,
  );
  const saved = backup.stored.get(
    "snapshots/2026-12-06T03-00-00-000Z/restaurants/a/dish-1.webp",
  );
  assert.deepEqual(saved.metadata.httpMetadata, { contentType: "image/webp" });
  assert.deepEqual(saved.metadata.customMetadata, { tenant: "cartel" });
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
  assert.equal(source.listCalls, 2);
  assert.equal(backup.stored.size, 3);
});

test("rejects missing or identical bucket bindings", async () => {
  await assert.rejects(
    runBackup({}, Date.now()),
    /Missing SOURCE_MEDIA or BACKUP_MEDIA/,
  );
  const bucket = makeBucket([]);
  await assert.rejects(
    runBackup({ SOURCE_MEDIA: bucket, BACKUP_MEDIA: bucket }, Date.now()),
    /must be different buckets/,
  );
});

test("fails the run if a source object cannot be read", async () => {
  const source = makeBucket([{ key: "missing.webp" }]);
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
