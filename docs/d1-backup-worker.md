# Scheduled D1 backup to R2

## Design

A dedicated Cloudflare Workflow exports the Production D1 database through Cloudflare's D1 Export API and stores the resulting SQL stream in the existing private R2 backup bucket `qr-menu-platform-media-backup-prod`.

- Schedule: `0 1 1 * *` — 01:00 UTC on the first day of each month (04:00 in Türkiye).
- Concurrency: one Workflow instance at a time.
- Storage: `snapshots/d1/` prefix, with an adjacent JSON manifest.
- The Worker has no public workers.dev endpoint.
- D1 export polling continues until Cloudflare provides a signed download URL; the Workflow then streams the SQL into R2 and verifies the stored object and manifest exist.
- The export URL and D1 token are never logged.

## Required secret

Create a dedicated Cloudflare API token for this account and Production D1 database with **D1 Write** permission. Cloudflare's export endpoint requires D1 Write; D1 Read is insufficient. Scope the token to the smallest available resource scope. Do not reuse the general deployment token.

Add the token to GitHub repository Settings → Environments → `production` → Environment secrets as `D1_EXPORT_TOKEN`. Do not paste the token into chat, source files, or workflow logs.

The deploy workflow is gated. It will not deploy on an ordinary push. Deployment requires the explicit workflow input confirmation or a commit containing `[deploy-d1-backup-worker]`. The first snapshot is a separate gated action: it runs only when `run_initial_d1_backup=yes` is selected or a commit contains `[run-initial-d1-backup]`.

## Operational warning

Cloudflare states that D1 may be unavailable to serve queries while an export is in progress. The monthly export is scheduled for 04:00 Türkiye time; the expected interruption should be assessed before enabling it. The export is polled continuously by the Workflow to avoid Cloudflare cancelling an in-progress export.

## Deployment trigger

A commit message containing `[deploy-d1-backup-worker]` explicitly activates the gated deployment job. This does not run the initial Production export; that remains separately gated.

## Verification

Unit tests cover authentication, API errors, the exact Cloudflare response shape, polling, signed URL download, streaming into R2, and manifest verification. Wrangler dry-run validates the Workflow and binding configuration. Production deployment and a real Production backup remain gated until the dedicated token is configured and deployment is explicitly approved.


<!-- Initial Production D1 backup explicitly authorized by the user on 2026-12-07. -->


The first Production export retry uses the required `output_format: polling` field on every poll request.


## First Production restore verification

On 2026-12-07, the first stored Production SQL snapshot was imported into an isolated disposable EU D1 database using Wrangler's D1 import flow. The 75,928-byte SQL object imported 210 queries, writing 599 rows. All eight required application tables were present and queryable. The disposable database was deleted after verification. The Production database and Production application Worker were not used as restore targets.

The temporary restore-test access endpoint has been removed; the backup Worker is again configured without a public workers.dev endpoint.
