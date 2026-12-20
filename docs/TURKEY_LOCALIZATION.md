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
- Turkey prices, WhatsApp/Instagram, Turkish intro video, privacy/terms and
  actual separate free-tier resources require owner approval or configuration
  before launch. Do not deploy, including previews, yet.

Verified during this port: 131 passing local Node tests, zero failures (explicit
suite excluding QR dependency tests); all 90 fetched base text files verified
by Git blob SHA before local changes. The local photo check also passed.
The Chromium launch failed because the executable was absent, not because a
visual test passed or failed on the product.
