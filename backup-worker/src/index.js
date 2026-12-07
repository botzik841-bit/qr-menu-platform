// Isolated R2 media backup Worker. Full snapshots are verified before retention cleanup.
const PAGE_SIZE = 1000;
const COPY_CONCURRENCY = 10;
const RETAIN_SNAPSHOTS = 6;
const MANIFEST_NAME = "_snapshot.json";

function snapshotPrefix(scheduledTime) {
  const date = new Date(scheduledTime);
  if (Number.isNaN(date.getTime())) throw new Error("Invalid scheduled backup time");
  const stamp = date.toISOString().replace(/[:.]/g, "-");
  return `snapshots/media/${stamp}/`;
}

async function listAll(bucket, options = {}) {
  const objects = [];
  let cursor;
  do {
    const page = await bucket.list({ ...options, limit: PAGE_SIZE, ...(cursor ? { cursor } : {}) });
    objects.push(...page.objects);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return objects;
}

async function copyObject(source, destination, key, prefix) {
  const object = await source.get(key);
  if (!object) throw new Error(`Source object disappeared during backup: ${key}`);
  const options = {};
  if (object.httpMetadata) options.httpMetadata = object.httpMetadata;
  if (object.customMetadata) options.customMetadata = object.customMetadata;
  await destination.put(`${prefix}${key}`, object.body, options);
}

async function copyPage(source, destination, objects, prefix) {
  for (let offset = 0; offset < objects.length; offset += COPY_CONCURRENCY) {
    await Promise.all(objects.slice(offset, offset + COPY_CONCURRENCY)
      .map((object) => copyObject(source, destination, object.key, prefix)));
  }
}

async function pruneSnapshots(bucket, keepPrefix) {
  const all = await listAll(bucket, { prefix: "snapshots/media/" });
  const prefixes = [...new Set(all
    .map((object) => {
      const rest = object.key.slice("snapshots/media/".length);
      const slash = rest.indexOf("/");
      return slash < 0 ? null : `snapshots/media/${rest.slice(0, slash + 1)}`;
    })
    .filter(Boolean))].sort().reverse();
  const retained = new Set(prefixes.slice(0, RETAIN_SNAPSHOTS));
  retained.add(keepPrefix);
  const obsolete = all.filter((object) => {
    const rest = object.key.slice("snapshots/media/".length);
    const slash = rest.indexOf("/");
    const prefix = slash < 0 ? null : `snapshots/media/${rest.slice(0, slash + 1)}`;
    return prefix && !retained.has(prefix);
  });
  for (let offset = 0; offset < obsolete.length; offset += PAGE_SIZE) {
    await bucket.delete(obsolete.slice(offset, offset + PAGE_SIZE).map((object) => object.key));
  }
  return { retainedSnapshots: retained.size, deletedObjects: obsolete.length };
}

export async function runBackup(env, scheduledTime) {
  if (!env.SOURCE_MEDIA || !env.BACKUP_MEDIA) {
    throw new Error("Missing SOURCE_MEDIA or BACKUP_MEDIA R2 binding");
  }
  if (env.SOURCE_MEDIA === env.BACKUP_MEDIA) {
    throw new Error("Source and backup bindings must be different buckets");
  }

  const prefix = snapshotPrefix(scheduledTime);
  const sourceObjects = await listAll(env.SOURCE_MEDIA);
  await copyPage(env.SOURCE_MEDIA, env.BACKUP_MEDIA, sourceObjects, prefix);

  const backupObjects = await listAll(env.BACKUP_MEDIA, { prefix });
  const backupByKey = new Map(backupObjects.map((object) => [object.key, object]));
  const mismatches = sourceObjects.filter((source) => {
    const backup = backupByKey.get(prefix + source.key);
    return !backup || backup.size !== source.size;
  }).map((object) => object.key);
  if (mismatches.length || backupObjects.length !== sourceObjects.length) {
    throw new Error(`Snapshot verification failed: ${mismatches.length} mismatches; expected ${sourceObjects.length} objects, found ${backupObjects.length}`);
  }

  const manifest = {
    formatVersion: 1,
    prefix,
    objects: sourceObjects.length,
    totalBytes: sourceObjects.reduce((sum, object) => sum + object.size, 0),
    verifiedAt: new Date().toISOString(),
  };
  await env.BACKUP_MEDIA.put(prefix + MANIFEST_NAME, JSON.stringify(manifest), {
    httpMetadata: { contentType: "application/json" },
  });

  // Cleanup is deliberately last: a failed/incomplete new snapshot never deletes older backups.
  const retention = await pruneSnapshots(env.BACKUP_MEDIA, prefix);
  const result = {
    ok: true,
    prefix,
    objectsCopied: sourceObjects.length,
    totalBytes: manifest.totalBytes,
    ...retention,
    completedAt: new Date().toISOString(),
  };
  console.log("R2 backup completed", JSON.stringify(result));
  return result;
}

export default {
  async fetch() {
    return new Response("Not found", { status: 404 });
  },
  async scheduled(controller, env) {
    await runBackup(env, controller.scheduledTime);
  },
};
