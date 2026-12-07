import { WorkflowEntrypoint } from "cloudflare:workers";
import { runD1BackupWorkflow } from "./d1-index.js";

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
  }
};
