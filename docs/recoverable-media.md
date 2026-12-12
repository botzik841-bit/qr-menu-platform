# Recoverable dish photos

## Protection
Deleting or replacing a previously published dish image removes its live D1 media reference, rebuilds the public snapshot and transactionally journals the old R2 key in retired_media. The same trigger covers full menu replacement and cascading restaurant deletion. The private R2 object is retained instead of physically deleted. Public image requests still require a live, active-tenant media record; retired objects are not served. Previously cached copies of public images cannot be recalled. Failed, never-published upload staging objects are still cleaned up when their absence from both live and retired references can be verified.

D1 Time Travel can restore references to old photo keys. Retaining the original immutable R2 objects helps those references remain usable. This is not a complete point-in-time R2 backup or a guarantee for photographs physically deleted before migration 0012. Existing independent R2 backup/restore checks remain necessary.

## Storage and operational decisions
- Retired objects are retained until a separately approved cleanup policy is implemented. No automated physical purge is introduced. This deliberately prioritizes recovery over minimum storage usage.
- Preview deployment reports live and retired metadata counts and byte totals separately, excluding retired keys that have become live again. Neither figure is the actual R2 bill: untracked objects, backup generations and operations also count.
- Before production activation, agree a recovery window (at least the actual D1 Time Travel window and the required backup recovery horizon), explicit erasure procedure, and actual R2 usage/budget. Do not apply an object creation-age lifecycle rule to the media bucket: it could delete currently published photographs.
- A future purge must re-check live references and verified backup dependencies, account for concurrent writes and restoration, and never delete source or backup objects automatically without a reviewed retention policy. D1 restoration may rewind the retirement journal.
- Customer-requested irreversible erasure needs an explicit authorized process including backups and cache limitations. Ordinary menu photo removal is not irreversible erasure.
- No changes to Production, backup schedules, Cloudflare plan or paid services.

## Verification
Local D1 integration checks cover replacement, owner deletion, dish deletion, admin replacement, isolation and re-reading original photo bytes after restoring an old metadata reference in a disposable fixture. Preview E2E removes a disposable photo from the public menu and verifies HTTP 404, then the deployment workflow retrieves the exact retired object from the private Preview bucket and compares the original bytes. Existing isolated D1/R2 restore tests remain separate.
