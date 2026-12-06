// One-time backup execution remains isolated to the backup Worker.
const PAGE_SIZE = 1000;
const COPY_CONCURRENCY = 10;

function snapshotPrefix(scheduledTime) {
  const date = new Date(scheduledTime);
  if (Number.isNaN(date.getTime())) {
    throw new Error("Invalid scheduled backup time");
  }
  const stamp = date.toISOString().replace(/[:.]/g, "-");
  return `snapshots/${stamp}/`;
}

async function copyObject(source, destination, key, prefix) {
  const object = await source.get(key);
  if (!object) {
    throw new Error(`Source object disappeared during backup: ${key}`);
  }

  const options = {};
  if (object.httpMetadata) options.httpMetadata = object.httpMetadata;
  if (object.customMetadata) options.customMetadata = object.customMetadata;

  await destination.put(`${prefix}${key}`, object.body, options);
}

async function copyPage(source, destination, objects, prefix) {
  for (let offset = 0; offset < objects.length; offset += COPY_CONCURRENCY) {
    const batch = objects.slice(offset, offset + COPY_CONCURRENCY);
    await Promise.all(
      batch.map((object) => copyObject(source, destination, object.key, prefix)),
    );
  }
}

export async function runBackup(env, scheduledTime) {
  if (!env.SOURCE_MEDIA || !env.BACKUP_MEDIA) {
    throw new Error("Missing SOURCE_MEDIA or BACKUP_MEDIA R2 binding");
  }
  if (env.SOURCE_MEDIA === env.BACKUP_MEDIA) {
    throw new Error("Source and backup bindings must be different buckets");
  }

  const prefix = snapshotPrefix(scheduledTime);
  let cursor;
  let copied = 0;

  do {
    const page = await env.SOURCE_MEDIA.list({
      limit: PAGE_SIZE,
      ...(cursor ? { cursor } : {}),
    });

    await copyPage(env.SOURCE_MEDIA, env.BACKUP_MEDIA, page.objects, prefix);
    copied += page.objects.length;
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);

  const result = {
    ok: true,
    prefix,
    objectsCopied: copied,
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
// Keep this backup Worker isolated from the application Worker.
// Scheduled test endpoint aligned with Wrangler CLI.
