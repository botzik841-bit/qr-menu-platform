const API_BASE = "https://api.cloudflare.com/client/v4";
const MAX_POLLS = 120;
const POLL_INTERVAL = "5 seconds";

export async function requestD1Export(env, body, fetchImpl = fetch) {
  if (!env.D1_EXPORT_TOKEN || !env.CLOUDFLARE_ACCOUNT_ID || !env.D1_DATABASE_ID) {
    throw new Error("D1 export configuration is incomplete");
  }
  const endpoint = `${API_BASE}/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/d1/database/${env.D1_DATABASE_ID}/export`;
  const response = await fetchImpl(endpoint, {
    method: "POST",
    headers: {
      authorization: `Bearer ${env.D1_EXPORT_TOKEN}`,
      "content-type": "application/json"
    },
    body: JSON.stringify(body)
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.success || !payload.result) {
    const detail = payload?.errors?.map((item) => item.message).filter(Boolean).join("; ");
    throw new Error(`Cloudflare D1 export API failed (HTTP ${response.status})${detail ? `: ${detail}` : ""}`);
  }
  if (payload.result.status === "error" || payload.result.error) {
    throw new Error(`Cloudflare D1 export failed: ${payload.result.error || "unknown export error"}`);
  }
  return payload.result;
}

export async function downloadAndStoreD1Export(env, signedUrl, event, fetchImpl = fetch) {
  if (!env.D1_BACKUPS || typeof signedUrl !== "string" || !signedUrl.startsWith("https://")) {
    throw new Error("D1 backup storage or download URL is invalid");
  }
  const download = await fetchImpl(signedUrl);
  if (!download.ok || !download.body) {
    throw new Error(`D1 export download failed (HTTP ${download.status})`);
  }

  const createdAt = new Date(event.timestamp ?? Date.now()).toISOString();
  const safeInstanceId = String(event.instanceId ?? "").replace(/[^a-zA-Z0-9_-]/g, "");
  if (!safeInstanceId) throw new Error("D1 backup workflow instance ID is invalid");
  const key = `snapshots/d1/${createdAt.replace(/[:.]/g, "-")}-${safeInstanceId}.sql`;

  await env.D1_BACKUPS.put(key, download.body, {
    httpMetadata: { contentType: "application/sql", cacheControl: "private, no-store" },
    customMetadata: {
      databaseId: env.D1_DATABASE_ID,
      createdAt,
      format: "cloudflare-d1-sql",
      workflowInstanceId: safeInstanceId
    }
  });

  const stored = await env.D1_BACKUPS.head(key);
  if (!stored || stored.size < 1) {
    throw new Error("D1 backup object was not found or is empty after upload");
  }

  const manifest = {
    databaseId: env.D1_DATABASE_ID,
    createdAt,
    workflowInstanceId: safeInstanceId,
    key,
    size: stored.size,
    etag: stored.etag ?? null,
    format: "cloudflare-d1-sql"
  };
  await env.D1_BACKUPS.put(`${key}.json`, JSON.stringify(manifest, null, 2), {
    httpMetadata: { contentType: "application/json", cacheControl: "private, no-store" }
  });
  const manifestHead = await env.D1_BACKUPS.head(`${key}.json`);
  if (!manifestHead || manifestHead.size < 1) {
    throw new Error("D1 backup manifest was not persisted to R2");
  }
  return manifest;
}

export async function runD1BackupWorkflow(env, event, step, fetchImpl = fetch) {
  const initial = await step.do("Start Production D1 export", async () => {
    const result = await requestD1Export(env, {
      output_format: "polling",
      dump_options: { compatibility: "d1" }
    }, fetchImpl);
    if (result.status === "complete" && !result.result?.signed_url) {
      throw new Error("Completed D1 export did not include a download URL");
    }
    if (result.status !== "complete" && !result.at_bookmark) {
      throw new Error("D1 export API did not return a polling bookmark");
    }
    return {
      bookmark: result.at_bookmark || null,
      signedUrl: result.result?.signed_url || null
    };
  });

  let exportResult = initial;
  for (let attempt = 0; !exportResult.signedUrl && attempt < MAX_POLLS; attempt++) {
    await step.sleep(`Wait for export completion ${attempt + 1}`, POLL_INTERVAL);
    exportResult = await step.do(`Poll Production D1 export ${attempt + 1}`, async () => {
      const result = await requestD1Export(env, {
        output_format: "polling",
        current_bookmark: initial.bookmark
      }, fetchImpl);
      return {
        bookmark: result.at_bookmark || initial.bookmark,
        signedUrl: result.result?.signed_url || null
      };
    });
  }

  if (!exportResult.signedUrl) {
    throw new Error("Production D1 export did not complete within the workflow polling window");
  }

  return step.do("Store and verify SQL backup in private R2", async () => {
    return downloadAndStoreD1Export(env, exportResult.signedUrl, event, fetchImpl);
  });
}


export async function startScheduledD1Backup(env, controller) {
  if (!env.D1_BACKUP_WORKFLOW || typeof env.D1_BACKUP_WORKFLOW.create !== "function") {
    throw new Error("D1 backup Workflow binding is unavailable");
  }
  const scheduledTime = Number(controller?.scheduledTime);
  if (!Number.isFinite(scheduledTime) || scheduledTime <= 0) {
    throw new Error("D1 backup Cron Trigger scheduled time is invalid");
  }
  const id = "d1-backup-" + scheduledTime;
  try {
    const instance = await env.D1_BACKUP_WORKFLOW.create({ id });
    return { created: true, id: instance.id };
  } catch (error) {
    if (error instanceof Error && error.message.includes("(instance.already_exists)")) {
      return { created: false, id };
    }
    throw error;
  }
}
