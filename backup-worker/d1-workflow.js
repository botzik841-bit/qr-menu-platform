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
  async fetch() {
    return new Response("Not found", { status: 404 });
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
