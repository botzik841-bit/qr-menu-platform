async function listAll(bucket, options = {}) {
  const objects = [];
  let cursor;
  do {
    const page = await bucket.list({ ...options, limit: 1000, ...(cursor ? { cursor } : {}) });
    objects.push(...page.objects);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return objects;
}

function stable(value) {
  if (value == null) return {};
  if (Array.isArray(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]));
}

async function digest(object) {
  const bytes = await object.arrayBuffer();
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export default {
  async fetch(request, env) {
    const allBackupObjects = await listAll(env.BACKUP_MEDIA);
    const prefixes = [...new Set(allBackupObjects
      .filter((object) => object.key.startsWith("snapshots/media/"))
      .map((object) => object.key.split("/").slice(0, 3).join("/") + "/"))].sort().reverse();
    const prefix = prefixes[0];
    if (!prefix) {
      return Response.json({ ok: false, error: "No snapshot found in backup bucket" }, { status: 409 });
    }

    const [sourceObjects, snapshotObjects, manifestObject] = await Promise.all([
      listAll(env.SOURCE_MEDIA),
      listAll(env.BACKUP_MEDIA, { prefix }),
      env.BACKUP_MEDIA.get(prefix + "_snapshot.json"),
    ]);
    const backupObjects = snapshotObjects.filter((object) => object.key !== prefix + "_snapshot.json");
    const backupByKey = new Map(backupObjects.map((object) => [object.key, object]));
    const mismatches = [];
    let manifest = null;
    if (!manifestObject) {
      mismatches.push({ key: prefix + "_snapshot.json", reason: "manifest_missing" });
    } else {
      try {
        manifest = JSON.parse(await manifestObject.text());
        if (manifest.formatVersion !== 1 || manifest.prefix !== prefix ||
            manifest.objects !== backupObjects.length) {
          mismatches.push({ key: prefix + "_snapshot.json", reason: "manifest_mismatch" });
        }
      } catch {
        mismatches.push({ key: prefix + "_snapshot.json", reason: "manifest_invalid" });
      }
    }

    for (const sourceInfo of sourceObjects) {
      const backupKey = prefix + sourceInfo.key;
      const backupInfo = backupByKey.get(backupKey);
      if (!backupInfo) {
        mismatches.push({ key: sourceInfo.key, reason: "missing" });
        continue;
      }
      if (sourceInfo.size !== backupInfo.size) {
        mismatches.push({ key: sourceInfo.key, reason: "size_mismatch" });
        continue;
      }

      const [source, backup] = await Promise.all([
        env.SOURCE_MEDIA.get(sourceInfo.key),
        env.BACKUP_MEDIA.get(backupKey),
      ]);
      if (!source || !backup) {
        mismatches.push({ key: sourceInfo.key, reason: "object_unreadable" });
        continue;
      }

      const [sourceHash, backupHash] = await Promise.all([digest(source), digest(backup)]);
      if (sourceHash !== backupHash) {
        mismatches.push({ key: sourceInfo.key, reason: "content_mismatch" });
        continue;
      }
      if (JSON.stringify(stable(source.httpMetadata)) !== JSON.stringify(stable(backup.httpMetadata)) ||
          JSON.stringify(stable(source.customMetadata)) !== JSON.stringify(stable(backup.customMetadata))) {
        mismatches.push({ key: sourceInfo.key, reason: "metadata_mismatch" });
      }
    }

    const result = {
      ok: sourceObjects.length > 0 && mismatches.length === 0 && backupObjects.length === sourceObjects.length,
      sourceObjects: sourceObjects.length,
      backupObjects: backupObjects.length,
      verifiedObjects: sourceObjects.length - mismatches.length,
      mismatches,
      prefix,
      manifest,
    };
    return Response.json(result, { status: result.ok ? 200 : 409 });
  },
};
