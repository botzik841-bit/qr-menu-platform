# Turkish localization — verification and safety

Base: feature/platform-v2 at 6165c34d2e38dc8743ff94459518a5b11fdcf1f9.
Previous Turkish branch at 60e1a4122f15b09941f9c0d5687759eb523080d7 is retained.

- The original CSS blocks of menu, login, dashboard, platform admin and landing
  are unchanged. The most recent restaurant features, including six templates,
  dish detail/favorites, calculator, stop list, bulk price/media/import,
  analytics, plan limits, branding and tenant scoping remain in the source.
- The landing embeds translated actual demo HTML in the same phone container.
  The new /platform/embed/:theme route allows framing only by its own origin;
  the ordinary demo, tenant menus, dashboard and admin still deny framing.
- Turkey-only Worker name, placeholder D1 ID, R2 name and rate limiter namespaces.
  No remote bindings, workflows, credentials, scheduled jobs or public routes.
  No Russian restaurant rows are seeded by migrations. Synthetic legacy rows
  are created only inside integration tests.
- All remote deployment configurations are removed; no deployment or paid service
  has been invoked. Russia-specific restore/backup shell scripts are removed.
- The SQLite JSON snapshot SQL explicitly marks aggregated arrays as JSON so that
  both older SQLite and modern SQLite keep menu sections/items as arrays.
- Local Node/SQLite integration/unit tests exercise behavior including auth,
  cross-tenant denial, publication revisions, media rollback and billing caps.
  Local SQLite is not Cloudflare D1. The QR dependency and Wrangler runtime were
  not installed in this environment; full build, native D1, and QR image tests
  remain to be executed when package access is available.
- Chromium was not installed at its reported location in this workspace;
  the actual browser audit could not launch. The new local-only audit is checked
  in for later execution, and visual layout/fonts have not been verified by rendering.
  The five CSS blocks were compared directly against the Russian base.
- Turkey prices, WhatsApp/Instagram, privacy/terms and
  actual separate free-tier resources require owner approval or configuration
  before launch. Do not deploy, including previews, yet.

Verified during this port: 131 passing local Node tests, zero failures (explicit
suite excluding QR dependency tests); all 90 fetched base text files verified
by Git blob SHA before local changes. The local photo check also passed.
The Chromium launch failed because the executable was absent, not because a
visual test passed or failed on the product.

## Local customer acceptance audit (2026-12-21)

- Installed the project's existing free npm build/test dependencies in a separate
  Turkish-only workspace. Built local QR bundle successfully; no cloud resources,
  remote data, production secrets or paid services used.
- Added a dedicated fresh-database customer lifecycle test and real Chromium
  customer audit. Tested admin provisioning (not public self-registration), login,
  owner editor, publication/revision handling, guest menu, photo isolation,
  all six template changes, analytics, password/session handling and logout.
- Browser customer audit passed the real admin/login/editor/cart/QR/stop-list/
  analytics/settings/logout scenario plus 35 section/viewport checks, after
  correcting the mobile save button. Separate image decoding confirmed the
  downloaded 900x900 QR and 1240x1748 table card both encode the local menu URL.
- Missing QR script now reports an error instead of breaking the whole owner
  cabinet or falsely reporting that onboarding failed; login handles network
  outages/rate limits. Reserved legacy slug 'cartel' cannot create an unusable
  new restaurant; the Cartel template remains selectable. Deleted analytics
  category/dish labels are translated. No fonts or other visual styling changed.
- 138 explicit unit/integration/backup tests passed using the local SQLite
  adapter. Earlier actual local Wrangler/D1 run passed all 136 product/backup
  tests; its extra legacy scheduled-runtime check failed because monitoring is
  intentionally disabled. Updated that separate test to assert the disabled
  state, and verified it. Live Cloudflare database and R2 are not provisioned.
- Confirmed Turkish Instagram handle is configured; WhatsApp remains blank.
  Local testing URLs must never be printed for customers. No deployments,
  workflows, public routes or remote bindings were enabled.
- Launch gates: real isolated infrastructure and final domain, approved TRY
  pricing and payment policy, contact details and reviewed Turkey documents.
  The final production QR must be re-generated after the actual domain is set.
