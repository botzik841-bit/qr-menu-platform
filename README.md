# QR MENU CHR — Türkiye (local development only)

This branch is an isolated Turkish copy based on the verified Russian platform revision
`6165c34d2e38dc8743ff94459518a5b11fdcf1f9` and the previous Turkish translations
`60e1a4122f15b09941f9c0d5687759eb523080d7`. Do not merge it into either Russian branch.

**NOT AUTHORIZED FOR HOSTING.** All deployment workflows and Russian Wrangler
configurations have been removed from this branch. The only Wrangler configuration
has an intentionally non-existent D1 ID, separate Turkish resource names, local-only
bindings, no public routes or Workers public URL. No real infrastructure
has been created. The deploy npm scripts deliberately stop. Do not run remote
Wrangler commands, copy existing secrets, or add live IDs before explicit approval.

## Local development

- Node.js 22+ and the dependencies in package.json (free open source tooling).
- `npm install` (requires access to the npm registry).
- `npm run build` (validates six bundled demo photos and builds the local QR library).
- `npx wrangler d1 migrations apply DB --local` creates only the local SQLite database.
- `npm run dev` listens on loopback, not a public website.
- `npm test` runs the Wrangler-based integration and unit tests.
- `QR_TEST_SQLITE=1 node --test tests/admin.test.js` uses the optional local
  SQLite test adapter instead of Wrangler; not a D1 runtime test.
- `npm run test:recovery` runs an isolated local D1/R2 restoration drill using disposable data. See docs/TURKEY_LOCAL_OPERATIONS.md.
- `npm run test:browser` runs the Turkish local browser suite with a Playwright
  Chromium install (or set CHROMIUM_PATH to an installed executable).

Root opens the Turkish product landing. Guest menu, login, owner dashboard,
admin UI and the six public demo templates share the original styles. The landing
demo phone embeds a **same-origin read-only commercial demo** instead of Russian
screenshots. All tenant/auth/admin routes retain frame denial. The introductory video uses the owner-supplied Turkish MP4 and its own poster,
with the unchanged Russian-base player layout. All six demo photos are the
existing demonstration photos from the prior project visual fixture, bundled locally.
No Russian restaurant seed or legacy restaurant static menu is included in the
current Turkish tree; schema migration ordering is retained.

Free has 15 dishes; START/BUSINESS/PREMIUM retain the server-side feature limits
and templates, but paid Turkish prices have not been approved. They are marked
pending in the UI, the TR billing API does not expose legacy Russian paid
amounts as Turkish prices, and recording payments is refused in the TR environment.
The original legacy billing implementation remains for regression testing, not use
in the Turkish market. New menu currency defaults to ₺ and timezone to Europe/Istanbul.
The approved Turkish Instagram handle is configured; WhatsApp remains unset.

Russian deployment, backup and recovery runbooks and obsolete preview provisioners
are not included in this Turkish branch. They remain in Russian Git history.
Retained generic backup implementations and technical notes are reference/test code only,
not permission to configure or run a remote backup. See docs/TURKEY_LOCAL_OPERATIONS.md.
See docs/TURKEY_LOCALIZATION.md for verification scope and launch blockers.

## Turkey commercial preparation (not publishable)

- The QR section offers a separate A4 price-list page based on the public menu snapshot, free in every tier; it is not a substitute for the restaurant’s own compliance checks.
- See docs/TURKEY_COMMERCIAL_PREP.md for pricing recommendations and no-spend launch gates.
- See docs/TURKEY_LEGAL_DRAFTS.md for unpublished Turkish draft documents; do not put them in public assets until reviewed and completed.
- See docs/TURKEY_RESTAURANT_GUIDE.md for the unpublished Turkish owner quick-start guide.
