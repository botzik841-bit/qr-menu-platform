# Restaurant plans (manual commercial management)

| Plan | All five templates, owner editor, photo upload, search and QR | Calculator | Analytics |
|---|---|---|---|
| START | Yes | No | Off |
| BUSINESS | Yes | Yes | Opens by day/hour, 7 or 30 days |
| PREMIUM | Yes | Yes | BUSINESS plus category clicks, cart additions, previous-period comparison |

The plan is a server-side entitlement, not a payment system. A platform administrator chooses a plan when onboarding a restaurant, or checks its current plan in the admin UI and explicitly assigns a new one. Restaurant owners cannot assign their own plan. Managed plan flags are changed atomically; D1 triggers reject inconsistent flags. Existing restaurants have a null plan and keep all pre-migration flags until the administrator assigns a plan. The legacy Cartel menu is deliberately excluded from plan assignment until migrated.

Changing plan does not modify the menu, snapshots, photos, dish IDs, owner sessions, slug or QR link. Downgrading switches collection/access off as appropriate; historical aggregate statistics are retained, not deleted. A guest may need to reload an already open menu. Analytics counts approximate interactions, not unique visitors or purchases.

## Commercial terms
The discussed proposed connection/maintenance prices are START 4,900 RUB / 490 RUB per month; BUSINESS 7,900 / 790; PREMIUM 11,900 / 1,190. First month included. Individual design, assisted updates and priority support are manual services, not automated features. Confirm commercial terms and service workload before publication. No automatic invoicing, payment collection, expiration, or recurring charges are implemented.

## Verification
- Run npm test and npm run test:browser.
- Preview E2E assigns all three plans to a disposable tenant, checks actual features, photo/menu preservation, and access.
- For a legacy tenant: GET /api/admin/restaurants/:slug/plan shows plan_key null and existing flags. Assign with PUT and a plan_key. The older cart/analytics endpoints remain compatible with unassigned tenants but cannot change managed plan entitlements.
- Do not deploy production without explicit approval and a verified backup/migration review.
