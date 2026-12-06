import test from "node:test";
import assert from "node:assert/strict";
import worker from "./restore-e2e.js";

function makeBucket() {
  const objects = new Map();
  return {
    objects,
    async put(key, value, options = {}) {
      let bytes;
      if (value instanceof ReadableStream) {
        bytes = new Uint8Array(await new Response(value).arrayBuffer());
      } else if (value instanceof ArrayBuffer) {
        bytes = new Uint8Array(value);
      } else {
        bytes = new Uint8Array(value);
      }
      objects.set(key, {
        bytes,
        httpMetadata: options.httpMetadata || {},
        customMetadata: options.customMetadata || {},
      });
    },
    async get(key) {
      const object = objects.get(key);
      if (!object) return null;
      return {
        body: new Blob([object.bytes]).stream(),
        arrayBuffer: async () => object.bytes.slice().buffer,
        httpMetadata: object.httpMetadata,
        customMetadata: object.customMetadata,
      };
    },
    async head(key) {
      const object = objects.get(key);
      return object ? { key, size: object.bytes.byteLength } : null;
    },
    async list({ prefix = "", limit = 1000, cursor } = {}) {
      const keys = [...objects.keys()].filter((key) => key.startsWith(prefix)).sort();
      const offset = cursor ? Number(cursor) : 0;
      const page = keys.slice(offset, offset + limit);
      const next = offset + page.length;
      return {
        objects: page.map((key) => ({ key, size: objects.get(key).bytes.byteLength })),
        truncated: next < keys.length,
        cursor: next < keys.length ? String(next) : undefined,
      };
    },
    async delete(key) {
      objects.delete(key);
    },
  };
}

test("isolated R2 backup test restores bytes and metadata after deleting the source", async () => {
  const env = {
    SOURCE_MEDIA: makeBucket(),
    BACKUP_MEDIA: makeBucket(),
    RESTORE_MEDIA: makeBucket(),
  };
  const response = await worker.fetch(
    new Request("https://restore-e2e.test/__run", { method: "POST" }),
    env,
  );
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.ok, true);
  assert.equal(result.sourceDeleted, true);
  assert.equal(result.restored, true);
  assert.equal(result.bytesMatch, true);
  assert.equal(result.metadataMatch, true);
  assert.match(result.snapshotPrefix, /^snapshots\//);
  assert.equal(env.SOURCE_MEDIA.objects.size, 0);
  assert.equal(env.BACKUP_MEDIA.objects.size, 0);
  assert.equal(env.RESTORE_MEDIA.objects.size, 0);
});

test("isolated R2 restore endpoint requires three distinct bucket bindings", async () => {
  const bucket = makeBucket();
  const response = await worker.fetch(
    new Request("https://restore-e2e.test/__run", { method: "POST" }),
    { SOURCE_MEDIA: bucket, BACKUP_MEDIA: bucket, RESTORE_MEDIA: makeBucket() },
  );
  assert.equal(response.status, 500);
  assert.match((await response.json()).error, /Three distinct R2 test buckets/);
});
