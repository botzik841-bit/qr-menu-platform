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
- The isolated Cloudflare monitor is separate from deployment probes. See the scheduled monitoring section below. Personal notification delivery and independent-provider outage detection remain launch gates.
- Keep the existing Production backup schedules unchanged. Verify actual D1 Time Travel window and measure export impact before increasing full SQL exports. R2 full snapshot generations accumulate; set a budget and retention policy before increasing frequency.
- Preview theme provisioning creates 30 photo uploads on each run. Old demo links have been shared, so do not automatically delete old demo restaurants or photos. Review inventory and choose a safe retirement policy for synthetic fixtures. Do not clean unknown or production objects.
- New owner photo uploads are optimized locally; previously stored photos and backups remain unchanged.
- Test physical iOS/Android phones and printed QR signs, approve public domain and contact channel, and explicitly authorize the Production release with recovery plan.

## Scheduled monitoring
The separate Worker qr-menu-availability-dev has no public route, secrets or D1/R2 bindings. It checks every 15 minutes (minutes 7, 22, 37, 52 UTC). At each run it reads the verified disposable Minimal demo (preview-minimal-48933665808), its database health, menu JSON, HTML and one actual photo HEAD, and Production /api/health only. Both targets are evaluated independently. It does not change any restaurant, trigger analytics events or deploy Production. Keep the reference demo while this monitor uses it.

A successful run writes one structured qr_menu_availability log; a failure writes a structured error and throws to record a failed scheduled invocation. Cloudflare Dashboard > Workers & Pages > qr-menu-availability-dev > Observability > Logs is the log viewer. Inspect the scheduled invocation history after deployment. No email, Telegram, or other personal notification is configured; the monitor does not yet detect complete Cloudflare outages independently. Do not claim actual Production image delivery is tested: the Production check only verifies the health endpoint.

Estimated usage at steady state: 96 monitor invocations and at most 480 public target requests/day (384 Preview and 96 Production). Other account usage and pricing still apply. No new paid service is enabled. No change to main or existing cron jobs. The workflow verifies actual target responses, a manually triggered local scheduled handler, deployed Worker and registered schedule. Actual scheduled invocations must be confirmed in Cloudflare logs; registration alone is not evidence of a successful periodic run.

To stop it, set triggers.crons to [] in wrangler.availability-monitor.jsonc and deploy only this Worker through the reviewed development workflow. Do not modify the existing backup or platform Workers.
