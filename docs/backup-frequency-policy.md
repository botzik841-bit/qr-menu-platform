# Backup frequency and retention policy

Status: proposal only, reviewed 2026-12-07. No Production schedule or data was changed.

## Current verified configuration

- Production D1 SQL export: monthly, `0 1 1 * *` UTC (04:00 Türkiye).
- Production R2 media snapshot: monthly, `0 3 1 * *` UTC (06:00 Türkiye).
- Both jobs write into the private bucket `qr-menu-platform-media-backup-prod`, using separate prefixes.
- The R2 backup implementation lists and copies every object in the source bucket into a new timestamped snapshot. It is a full snapshot, not a delta/incremental backup.
- The R2 backup implementation currently has no retention/garbage-collection step. Each successful run retains another complete generation.
- The D1 exporter polls the Cloudflare D1 Export API until a signed URL is available, then streams the SQL dump into R2.

## Important operational constraints

Cloudflare documents that a D1 database may be unavailable to serve queries while a SQL export is in progress. The export must be polled continuously or Cloudflare cancels it. Therefore, increasing the D1 export frequency increases the number of potential service interruptions. The duration of a real Production export has not yet been measured under normal customer traffic.

R2 snapshots do not invoke the D1 export API, but the current implementation copies the entire source bucket on every run. Increasing snapshot frequency without retention or incremental-copy logic multiplies stored copies and Class A operations. Do not assume a daily schedule is free merely because R2 has a free usage allowance.

## Proposed policy — not activated

### Before the first real restaurant

1. Keep the current Production schedules unchanged.
2. Keep Cloudflare D1 Time Travel as the short-term recovery layer; confirm the actual account retention window (Free: 7 days; Paid: 30 days).
3. Do not run extra Production D1 exports just to test the scheduler.
4. When a real restaurant uploads its first photo, perform a controlled R2 snapshot and restore that exact object into a separate test prefix/bucket. Verify bytes and HTTP/custom metadata.

### After the first real restaurant is onboarded

1. Prefer improving R2 backup frequency first, because it does not require the D1 SQL export. However, before changing the schedule, implement a retention policy or incremental snapshots and estimate storage/operation growth from actual media volume.
2. For D1, first measure the duration of one export in an agreed low-traffic maintenance window. Record start/end time, query availability impact, SQL size, and successful restore verification.
3. Only after that measurement, decide whether weekly D1 exports are acceptable. Do not move to daily full exports unless a measured recovery objective requires it and the availability impact is explicitly accepted.
4. Keep at least one tested off-database SQL snapshot and one tested media snapshot. Define retention in calendar days/generations and test that cleanup cannot delete the newest verified backup.

## Suggested initial recovery objectives for discussion

These are proposed targets, not current guarantees:

- RPO (maximum acceptable data loss): 24 hours for media; 7 days for D1 until a safer export approach is validated.
- RTO (target time to restore service): 4 hours for a small pilot, subject to a timed end-to-end restore drill.

Do not advertise these targets as contractual SLAs until timed restore exercises demonstrate them.

## Required decisions before changing Production schedules

- Confirm the intended RPO/RTO.
- Agree on a D1 export maintenance window after measuring current export duration.
- Decide R2 retention and storage budget before increasing full-snapshot frequency.
- Confirm Cloudflare plan and current D1 Time Travel retention.
- Explicitly authorize the Production schedule change.

## Official Cloudflare references

- D1 export API and query-availability warning: https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/export/
- Scheduled D1 backup example: https://developers.cloudflare.com/workflows/examples/backup-d1/
- D1 Time Travel retention: https://developers.cloudflare.com/d1/reference/time-travel/
- R2 pricing: https://developers.cloudflare.com/r2/pricing/
