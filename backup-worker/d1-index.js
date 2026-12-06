const API_BASE = "https://api.cloudflare.com/client/v4";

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

  const createdAt = new Date(event.timestamp).toISOString();
  const safeInstanceId = String(event.instanceId).replace(/[^a-zA-Z0-9_-]/g, "");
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
    format: "cloudflare-d1-sql"
  };
  await env.D1_BACKUPS.put(`${key}.json`, JSON.stringify(manifest, null, 2), {
    httpMetadata: { contentType: "application/json", cacheControl: "private, no-store" }
  });
  return manifest;
}
