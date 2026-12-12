# Commercial launch checklist

The feature branch and Preview are the pre-production environment. This document is an operational checklist, not authorization to change Production.

## Product and pilot
- Verify five templates and all eleven color variants in the latest browser audit and on a physical phone. Verify new PREMIUM logo and the QR table PNG/PDF by scanning a printed sample.
- Verify onboarding, owner access, editor save, text import, photo assignment, public menu, template switching, tariff permissions, analytics and manual payment ledger against a disposable tenant only.
- Confirm current approved prices: START 4900 / 490 RUB, BUSINESS 7900 / 690 RUB, PREMIUM 11900 / 990 RUB; connection includes first month. Confirm scope of manual support. Do not advertise a POS, orders, online billing or exact unique visitors.
- Commercial preview: /platform/info. It is noindex. Default commercial demos are read-only at /platform/demo/{luxury,minimal,modern,warm,cartel}, with no tenant records, analytics or payment ledger entries. Demo photos are prepared from the existing demonstration photo sources during deployment and served as same-origin static assets; source pages and standard Unsplash license for all six current photo IDs reviewed 2026-12-12; see [commercial-demo-photo-provenance.md](commercial-demo-photo-provenance.md). Preview alone supports an explicit demo_run override for verified temporary integration demos. The commercial page renders compact samples using public menu data and photos, without iframes or changes to frame protection. Configure approved public business contacts via Worker variables PUBLIC_WHATSAPP (international digits without spaces, optionally leading +) and PUBLIC_INSTAGRAM (username, optionally leading @). The page hides unconfigured channels. WhatsApp opens a prefilled message and requires the visitor to send it; Instagram opens the conversation without automatic message delivery. Restaurant names are not stored by the platform. Verify the real contact destination before promotion.
- Custom domain deferred until clients are acquired; use the existing Production workers.dev address after explicit release authorization and successful smoke checks. No domain purchase or DNS modification has been made. Keep legacy Cartel URLs intact; do not switch the existing root route.

## Release gates
- Latest Test, Validate Production Config and Deploy Preview workflows successful for the exact candidate commit.
- Review all migrations and verify current Production backup/restore and actual Cloudflare D1 retention. Check actual Cloudflare limits and usage; estimate media and backup storage from real traffic. No new paid services by default.
- Establish recovery owner, RPO/RTO, media backup retention and alerting. Existing backup schedules are not changed by this release. See OPERATIONS_RECOVERY.md and backup-frequency-policy.md. Never delete the latest verified backup.
- Review shared administrator token handling; use secure channel, no token in Git or logs. Check auth rate limits, tenant isolation, large-request limits, analytics throttling. Approximate edge counters do not eliminate distributed bot traffic.
- Confirm the Production migration and rollback plan, backup and maintenance window, then obtain separate explicit release authorization. Never restore onto Production automatically.
- After an authorized release: verify public health, owner login, real first customer photo upload, QR scan and isolated R2 restoration with byte/metadata match. Retain a tested recovery point.
- For first customer: create one real restaurant only after consent; set correct currency/timezone and plan, verify menu on their phone, deliver permanent final QR address (not a Preview address), record only actual payment.
- Manual ledger limitations: correction/refund/backdated entries and automatic invoices, payments and suspension are not implemented. Do not record fictitious receipts. Menu remains available when overdue.

## Current scope
No local installation is necessary for restaurant owners; editor, photo processing, branding and QR export run in the browser. Text import uses the explicit format in menu-import-and-analytics-safety.md, not arbitrary PDF/OCR or Excel parsing. Real domain, contact channel, legal/commercial terms and first-customer deployment remain separate decisions.

## Release-candidate evidence, 2026-12-12
- Owner confirmed the mobile messenger transition works and supplied iPhone screenshots showing populated hero, theme samples and contact form for the prior candidate (PR 53, Preview 350). Recheck the three replacement demo photos after deployment.
- Owner supplied a Cloudflare Workflow completion screenshot for a fresh Production D1 SQL export at 13:03 UTC (16:03 Türkiye), 75,928 bytes, all four steps completed, private R2 storage verification successful. The screenshot supports successful creation and storage verification, not a fresh restoration drill or proof of database contents. Previous isolated restore evidence is in OPERATIONS_RECOVERY.md. No backups deleted or schedule changed.
- Production release still requires explicit separate authorization and successful final checks; no Production deployment was performed for this preparation.
