const API_BASE = "https://api.cloudflare.com/client/v4";
const POLL_INTERVAL_MS = 2000;
const MAX_POLLS = 180;

function utcKey(date) {
  return date.toISOString().replace(/[:.]/g, "-");
}

async function apiRequest(url, token, body, fetchImpl) {
  const response = await fetchImpl(url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json"
    },
    body: JSON.stringify(body)
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.success) {
    const detail = payload?.errors?.map((item) => item.message).filter(Boolean).join("; ");
    throw new Error(`Cloudflare D1 export API failed (HTTP ${response.status})${detail ? `: ${detail}` : ""}`);
  }
  return payload.result;
}

export async function runD1Backup(env, fetchImpl = fetch, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), now = () => new Date()) {
  if (!env.D1_EXPORT_TOKEN || !env.CLOUDFLARE_ACCOUNT_ID || !env.D1_DATABASE_ID || !env.D1_BACKUPS) {
    throw new Error("D1 backup configuration is incomplete");
  }

  const endpoint = `${API_BASE}/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/d1/database/${env.D1_DATABASE_ID}/export`;
  let result = await apiRequest(endpoint, env.D1_EXPORT_TOKEN, {
    output_format: "polling",
    dump_options: { compatibility: "d1" }
  }, fetchImpl);

  for (let attempt = 0; result?.status !== "complete"; attempt++) {
    if (result?.status === "error" || result?.error) {
      throw new Error(`Cloudflare D1 export failed: ${result.error || "unknown export error"}`);
    }
    if (attempt >= MAX_POLLS) {
      throw new Error("Cloudflare D1 export did not complete before the polling deadline");
    }
    if (!result?.at_bookmark) {
      throw new Error("Cloudflare D1 export response did not include a polling bookmark");
    }
    await sleep(POLL_INTERVAL_MS);
    result = await apiRequest(endpoint, env.D1_EXPORT_TOKEN, {
      output_format: "polling",
      current_bookmark: result.at_bookmark,
      dump_options: { compatibility: "d1" }
    }, fetchImpl);
  }

  const signedUrl = result?.result?.signed_url;
  if (typeof signedUrl !== "string" || !signedUrl.startsWith("https://")) {
    throw new Error("Completed D1 export did not provide a valid download URL");
  }

  const download = await fetchImpl(signedUrl);
  if (!download.ok || !download.body) {
    throw new Error(`D1 export download failed (HTTP ${download.status})`);
  }

  const createdAt = now().toISOString();
  const key = `snapshots/d1/${utcKey(new Date(createdAt))}.sql`;
  await env.D1_BACKUPS.put(key, download.body, {
    httpMetadata: { contentType: "application/sql", cacheControl: "private, no-store" },
    customMetadata: {
      databaseId: env.D1_DATABASE_ID,
      createdAt,
      format: "cloudflare-d1-sql"
    }
  });

  const stored = await env.D1_BACKUPS.head(key);
  if (!stored || stored.size < 1) {
    throw new Error("D1 backup object was not found or is empty after upload");
  }

  const manifest = {
    databaseId: env.D1_DATABASE_ID,
    createdAt,
    key,
    size: stored.size,
    format: "cloudflare-d1-sql",
    atBookmark: result.at_bookmark || null
  };
  await env.D1_BACKUPS.put(`${key}.json`, JSON.stringify(manifest, null, 2), {
    httpMetadata: { contentType: "application/json", cacheControl: "private, no-store" }
  });

  return manifest;
}

export default {
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(runD1Backup(env).then((result) => {
      console.log("D1 backup completed", JSON.stringify({
        key: result.key,
        size: result.size,
        createdAt: result.createdAt
      }));
    }).catch((error) => {
      console.error("D1 backup failed", error instanceof Error ? error.message : String(error));
      throw error;
    }));
  },

  async fetch() {
    return new Response("Not found", { status: 404 });
  }
};
