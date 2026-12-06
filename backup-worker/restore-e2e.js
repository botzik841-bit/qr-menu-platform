import { runBackup } from "./src/index.js";

function equalBytes(a, b) {
  if (a.byteLength !== b.byteLength) return false;
  const left = new Uint8Array(a);
  const right = new Uint8Array(b);
  return left.every((value, index) => value === right[index]);
}

function stable(value) {
  if (value == null) return {};
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]));
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (request.method === "GET" && path === "/__health") {
      return Response.json({ ok: true });
    }
    if (request.method !== "POST" || path !== "/__run") {
      return new Response("Not found", { status: 404 });
    }

    if (!env.SOURCE_MEDIA || !env.BACKUP_MEDIA || !env.RESTORE_MEDIA ||
        new Set([env.SOURCE_MEDIA, env.BACKUP_MEDIA, env.RESTORE_MEDIA]).size !== 3) {
      return Response.json({ ok: false, error: "Three distinct R2 test buckets are required" }, { status: 500 });
    }

    const key = "__restore-e2e__/" + crypto.randomUUID() + ".bin";
    const payload = new TextEncoder().encode("qr-menu-r2-restore-e2e\0verified-payload\n");
    const metadata = {
      httpMetadata: { contentType: "application/octet-stream", cacheControl: "no-store" },
      customMetadata: { purpose: "isolated-restore-e2e", fixture: "do-not-use-in-production" },
    };
    let backupKey;
    let result;

    try {
      await env.SOURCE_MEDIA.put(key, payload, metadata);
      const backup = await runBackup(env, Date.now());
      backupKey = backup.prefix + key;

      const backupObject = await env.BACKUP_MEDIA.get(backupKey);
      if (!backupObject) throw new Error("Backup object was not written");

      await env.SOURCE_MEDIA.delete(key);
      const sourceDeleted = (await env.SOURCE_MEDIA.head(key)) === null;
      if (!sourceDeleted) throw new Error("Test source object could not be removed before restore");

      const backupBytes = await backupObject.arrayBuffer();
      await env.RESTORE_MEDIA.put(key, backupBytes, {
        httpMetadata: backupObject.httpMetadata,
        customMetadata: backupObject.customMetadata,
      });
      const restoredObject = await env.RESTORE_MEDIA.get(key);
      if (!restoredObject) throw new Error("Restored object is missing");

      const restoredBytes = await restoredObject.arrayBuffer();
      const bytesMatch = equalBytes(payload, restoredBytes);
      const metadataMatch =
        JSON.stringify(stable(restoredObject.httpMetadata)) === JSON.stringify(stable(metadata.httpMetadata)) &&
        JSON.stringify(stable(restoredObject.customMetadata)) === JSON.stringify(stable(metadata.customMetadata));
      if (!bytesMatch || !metadataMatch) throw new Error("Restored object does not match its original bytes and metadata");

      result = {
        ok: true,
        sourceDeleted,
        restored: true,
        bytesMatch,
        metadataMatch,
        snapshotPrefix: backup.prefix,
      };
    } catch (error) {
      result = { ok: false, error: error?.message || String(error) };
    } finally {
      await Promise.allSettled([
        env.SOURCE_MEDIA.delete(key),
        env.RESTORE_MEDIA.delete(key),
        ...(backupKey ? [env.BACKUP_MEDIA.delete(backupKey)] : []),
      ]);
    }

    return Response.json(result, { status: result.ok ? 200 : 500 });
  },
};
