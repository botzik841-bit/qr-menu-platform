import { runBackup } from "./src/index.js";

// Temporary entrypoint used only by the gated GitHub Actions remote preview.
// This file is not the deployed monthly backup Worker entrypoint.
export default {
  async fetch(request, env) {
    if (request.method !== "POST" || new URL(request.url).pathname !== "/__run-initial-backup") {
      return new Response("Not found", { status: 404 });
    }
    try {
      const result = await runBackup(env, Date.now());
      return Response.json(result);
    } catch (error) {
      console.error("Initial R2 backup failed", error);
      return Response.json({ ok: false, error: error?.message || String(error) }, { status: 500 });
    }
  },
};
