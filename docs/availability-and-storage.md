# Availability and storage readiness

## Automated checks
Every Preview deployment now includes a read-only health probe against the freshly provisioned Minimal demo, in addition to onboarding E2E and isolated R2 restoration. It checks D1 connectivity, R2 binding, the public menu JSON and HTML, the expected template, and a real local image URL using HEAD. No login, payment or analytics events are created by the probe. Failures block the Preview deployment workflow's success status. Timings are individual request durations, not an SLA.

A metadata-only D1 inventory reports the number of referenced photos and their summed byte sizes. It is not the Cloudflare billing total: R2 can contain old versions, unreferenced objects and backup generations. The Preview query is read-only and non-blocking. Production data is not queried by the new workflow.

Run with Node.js 22 (already used by CI):
- `node scripts/check-availability.mjs preview`
- `node scripts/check-availability.mjs preview <verified-preview-run-id>`
- `node scripts/check-availability.mjs production` (read-only, legacy Cartel; if no local image exists, the result explicitly reports photoChecked=false).

## Before commercial release
- Check actual usage/plan in Cloudflare dashboard: Workers requests, D1 rows read/written and storage, R2 storage and Class A/B operations. Inspect the backup bucket independently. No account analytics or billing API credentials are available to this implementation.
- Do not mistake deployment probes for 24/7 monitoring. An independent scheduled availability check and a notification recipient must be configured before launch. GitHub scheduled workflows execute on the default branch; do not change main just to activate one. An external monitor is not enabled by this PR.
- Keep the existing Production backup schedules unchanged. Verify actual D1 Time Travel window and measure export impact before increasing full SQL exports. R2 full snapshot generations accumulate; set a budget and retention policy before increasing frequency.
- Preview theme provisioning creates 30 photo uploads on each run. Old demo links have been shared, so do not automatically delete old demo restaurants or photos. Review inventory and choose a safe retirement policy for synthetic fixtures. Do not clean unknown or production objects.
- New owner photo uploads are optimized locally; previously stored photos and backups remain unchanged.
- Test physical iOS/Android phones and printed QR signs, approve public domain and contact channel, and explicitly authorize the Production release with recovery plan.
