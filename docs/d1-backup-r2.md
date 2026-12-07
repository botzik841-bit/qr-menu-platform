# D1 backups in R2

## Implementation

The D1 SQL export workflow is defined in `.github/workflows/d1-backup-r2.yml`.
It is manual-only by design. It has two explicit targets:

- `preview`: creates two disposable D1 databases, tests SQL export and restore, deletes both test databases, then exports the Preview database to a dedicated Preview R2 bucket and downloads the uploaded SQL file to verify its SHA-256 checksum.
- `production`: runs only when the workflow input `confirm_production_backup` is explicitly set to `yes`. It reads Production D1 using Wrangler's export command and writes the SQL dump, checksum and manifest under the `d1/` prefix in the existing private Production backup bucket. It does not alter Production D1.

Cloudflare documents that remote D1 export can temporarily make the database unavailable to serve queries while the export runs. Schedule Production exports during a quiet period and confirm the expected interruption window before running them. The script uses `--skip-confirmation` only to make the explicit CI operation non-interactive; it does not remove this operational impact.\n\nThe SQL dump is accompanied by a SHA-256 file and a JSON manifest containing the database name, UTC timestamp, object key, byte count and checksum. The workflow does not print SQL contents or secrets to logs.

## Operational limits

- The workflow is intentionally not scheduled. Enabling a recurring Production export is a separate operational decision and must be approved before adding a schedule or activating it.
- Production backup is not yet claimed as verified until the gated Production workflow has actually run successfully.
- Recovery uses a new disposable D1 database first; never restore over the live Production database as part of a routine test.
- The existing monthly R2 media backup remains independent and unchanged.
