import { WorkflowEntrypoint } from "cloudflare:workers";
import { requestD1Export, downloadAndStoreD1Export } from "./d1-index.js";

const MAX_POLLS = 120;

export class D1BackupWorkflow extends WorkflowEntrypoint {
  async run(event, step) {
    const initial = await step.do("Start Production D1 export", async () => {
      const result = await requestD1Export(this.env, {
        output_format: "polling",
        dump_options: { compatibility: "d1" }
      });
      if (result.status === "complete" && !result.result?.signed_url) {
        throw new Error("Completed D1 export did not include a download URL");
      }
      if (result.status !== "complete" && !result.at_bookmark) {
        throw new Error("D1 export API did not return a polling bookmark");
      }
      return {
        bookmark: result.at_bookmark || null,
        signedUrl: result.result?.signed_url || null,
        filename: result.result?.filename || null
      };
    });

    let exportResult = initial;
    for (let attempt = 0; !exportResult.signedUrl && attempt < MAX_POLLS; attempt++) {
      await step.sleep(`Wait for export completion ${attempt + 1}`, "5 seconds");
      exportResult = await step.do(`Poll Production D1 export ${attempt + 1}`, async () => {
        const result = await requestD1Export(this.env, {
          output_format: "polling",
          current_bookmark: initial.bookmark,
          dump_options: { compatibility: "d1" }
        });
        return {
          bookmark: result.at_bookmark || initial.bookmark,
          signedUrl: result.result?.signed_url || null,
          filename: result.result?.filename || null
        };
      });
    }

    if (!exportResult.signedUrl) {
      throw new Error("Production D1 export did not complete within the workflow polling window");
    }

    const manifest = await step.do("Store and verify SQL backup in private R2", async () => {
      return downloadAndStoreD1Export(this.env, exportResult.signedUrl, event);
    });

    console.log("Production D1 backup completed", JSON.stringify({
      key: manifest.key,
      size: manifest.size,
      createdAt: manifest.createdAt
    }));
    return manifest;
  }
}

export default {
  async fetch() {
    return new Response("Not found", { status: 404 });
  }
};
