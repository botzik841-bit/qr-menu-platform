# Commercial safety audit

## Changes under test
- Exact session expiration uses SQLite julianday rather than string comparisons of ISO timestamps with CURRENT_TIMESTAMP. Invalid expiry values are rejected. Expired sessions for the logging-in account are removed on successful login. Explicit cross-origin auth POSTs are rejected; existing non-browser clients without Origin remain compatible. Authentication JSON is byte-bounded before decoding.
- Owner GET returns menu.version alongside sections. The dashboard sends expected_version on publication and refuses stale drafts with HTTP 409; local draft remains in the editor until explicitly discarded. The API still accepts older clients without expected_version (but guards the server-side read-to-write interval). Such clients must adopt expected_version to receive full stale-draft protection.
- D1 batches insert a temporary assertion row (migration 0011) against the current snapshot version, perform content/media changes, rebuild the snapshot, and delete the assertion within the same transaction. A concurrent version change rolls back the entire guarded batch. Photo replacement also guards the read-to-write interval and never removes the previous image on a rejected write. A database failure during replacement may leave an unreferenced object if rollback cannot be verified; retaining it is safer than deleting a possibly published file. No bulk object cleanup has been enabled.
- New browser saves disable editing while in flight. Reload after conflict requires confirmation; automatic merge of conflicting edits is not implemented.

## Remaining launch gates
- Independent continuous uptime alerts; deployment probes are not continuous monitoring.
- Confirm actual Cloudflare billing and retention in the account; preview metadata is not total storage.
- Physical phone and printed QR verification, real contact channel, domain and terms, recovery ownership, production migration approval and first-client consent.
- Review full backup retention and restore in a separate target, rather than increasing frequency without knowing costs. No Production deployment or data mutation authorized.
- Authentication rate limiting remains approximate (successful login resets the IP bucket; distributed attempts remain possible). Review this policy before scaling; no claim of exhaustive penetration testing. Payment corrections/refunds and automatic payments remain outside current scope.
