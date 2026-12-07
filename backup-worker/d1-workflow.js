import { WorkflowEntrypoint } from "cloudflare:workers";
import { runD1BackupWorkflow, startScheduledD1Backup } from "./d1-index.js";

export class D1BackupWorkflow extends WorkflowEntrypoint {
  async run(event, step) {
    const manifest = await runD1BackupWorkflow(this.env, event, step);
    console.log("Production D1 backup completed", JSON.stringify({
      key: manifest.key,
      size: manifest.size,
      createdAt: manifest.createdAt,
      etag: manifest.etag
    }));
    return manifest;
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== "GET" || url.pathname !== "/__internal/backup-object") {
      return new Response("Not found", { status: 404 });
    }
    const authorization = request.headers.get("authorization");
    if (!env.D1_EXPORT_TOKEN || authorization !== `Bearer ${env.D1_EXPORT_TOKEN}`) {
      return new Response("Not found", { status: 404 });
    }
    const key = url.searchParams.get("key");
    if (!key || !/^snapshots\\/d1\\/[A-Za-z0-9T_.-]+\\.sql(?:\\.json)?$/.test(key) || key.includes("..")) {
      return new Response("Invalid backup key", { status: 400 });
    }
    const object = await env.D1_BACKUPS.get(key);
    if (!object) return new Response("Backup object not found", { status: 404 });
    const headers = new Headers();
    object.writeHttpMetadata(headers);
    headers.set("cache-control", "private, no-store");
    headers.set("x-backup-size", String(object.size));
    return new Response(object.body, { headers });
  },

  async scheduled(controller, env) {
    const result = await startScheduledD1Backup(env, controller);
    console.log("Monthly D1 backup Cron Trigger processed", JSON.stringify({
      workflowInstanceId: result.id,
      created: result.created,
      cron: controller.cron,
      scheduledTime: new Date(controller.scheduledTime).toISOString()
    }));
  }
};
