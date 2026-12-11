# Restaurant plans (manual commercial management)

| Plan | All five templates, owner editor, photo upload, search and QR | Calculator | Analytics |
|---|---|---|---|
| START | Yes | No | Off |
| BUSINESS | Yes | Yes | Opens by day/hour, 7 or 30 days |
| PREMIUM | Yes | Yes | BUSINESS plus category clicks, cart additions, previous-period comparison |

The plan is a server-side entitlement, not a payment system. A platform administrator chooses a plan when onboarding a restaurant, or checks its current plan in the admin UI and explicitly assigns a new one. Restaurant owners cannot assign their own plan. Managed plan flags are changed atomically; D1 triggers reject inconsistent flags. Existing restaurants have a null plan and keep all pre-migration flags until the administrator assigns a plan. The legacy Cartel menu is deliberately excluded from plan assignment until migrated.

Changing plan does not modify the menu, snapshots, photos, dish IDs, owner sessions, slug or QR link. Downgrading switches collection/access off as appropriate; historical aggregate statistics are retained, not deleted. A guest may need to reload an already open menu. Analytics counts approximate interactions, not unique visitors or purchases.

## Commercial terms
Approved connection/maintenance prices are START 4,900 RUB / 490 RUB per month; BUSINESS 7,900 / 690; PREMIUM 11,900 / 990. First month included. PREMIUM includes self-service logo, subtitle and decorative accent settings. Bespoke design work beyond those settings, assisted updates and priority support are manual services. Agree the scope of manual PREMIUM work before publication. No automatic invoicing, payment collection, expiration blocking, or recurring charges are implemented.

## Verification
- Run npm test and npm run test:browser.
- Preview E2E assigns all three plans to a disposable tenant, checks actual features, photo/menu preservation, and access.
- For a legacy tenant: GET /api/admin/restaurants/:slug/plan shows plan_key null and existing flags. Assign with PUT and a plan_key. The older cart/analytics endpoints remain compatible with unassigned tenants but cannot change managed plan entitlements.
- Do not deploy production without explicit approval and a verified backup/migration review.

## Manual payment ledger and administration

- The admin directory lists restaurants (50 per page), searches name/slug and filters by paid/overdue/untracked. Global totals include all restaurants, including Preview fixtures; only explicitly enrolled restaurants count toward projected monthly service revenue.
- Record a connection receipt only after payment is actually received: this includes one calendar month of service, starting today. A renewal starts on the existing paid-through date if still current, otherwise today. Dates use Europe/Moscow for RUB bookkeeping. Month-end dates clamp to the last day of the next month. The paid-through date is exclusive.
- Existing and new restaurants remain untracked until an actual connection receipt is confirmed. Old Cartel stays locked. No automatic charge or suspension, even when overdue. Plan changes affect the price of the next payment, not historical receipts or the current paid period; no automatic proration.
- The amount is fixed by the current plan on the server. Only administrators can read or confirm payments. Confirmation uses an idempotency UUID and checks the last paid period and plan, with atomic conditional insert. Duplicate or stale submissions cannot extend the period again.
- Dashboard totals: received this calendar month (actual recorded connection and renewal receipts, not profit), expected monthly service revenue (active enrolled restaurants at current rates, not money collected), overdue active restaurants. No receipt data is visible to guests or owners.
- Payment history shows the latest 100 receipts. This is an internal ledger, not fiscal receipts, invoicing, or a banking integration. Current UI records payments on the confirmation date; corrections/refunds/backdated entries are not implemented. Confirm only genuine receipts; avoid recording test receipts for real customers.
- Preview E2E and local D1 test billing; no real payment is made. Before production, review bookkeeping and data-retention requirements.

## PREMIUM branding
Logo (browser-resized PNG, maximum 256 px and 96 KiB binary), subtitle (80 characters) and decorative header accent. Existing templates, text contrast, QR URL and dishes are preserved. Branding is stored in D1 and included in backups. The owner explicitly saves changes. Only PREMIUM can edit and display branding; downgrade hides it without deleting the data. No external image service. Custom full template creation remains a manual service.
