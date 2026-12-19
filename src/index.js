import { commercialDemo, commercialPhotos } from "./commercial-demo.js";
import { brandingFor } from "./branding.js";
import { handleAdmin } from "./admin.js";
import { handleAuth } from "./auth.js";
import { handleOwner } from "./owner.js";
import { analyticsLevel, recordMenuEvent } from "./analytics.js";
import { snapshotStatement } from "./snapshot.js";

const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store"
};

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...JSON_HEADERS, ...extraHeaders }
  });
}

function notFound() {
  return json({ error: "not_found" }, 404);
}

async function serveMedia(request, env, slug, mediaId) {
  if (!env.DB || !env.MEDIA || !/^[a-z0-9][a-z0-9-]{0,46}[a-z0-9]$/.test(slug) || !/^[a-f0-9]{24}$/.test(mediaId)) return notFound();
  let row;
  try {
    row = await env.DB.prepare("SELECT m.r2_key, m.mime_type FROM media m JOIN restaurants r ON r.id = m.restaurant_id WHERE r.slug = ?1 AND r.is_active = 1 AND m.id = ?2 LIMIT 1").bind(slug, mediaId).first();
  } catch (error) {
    console.error("media metadata lookup failed", error && error.message);
    return json({ error: "database_unavailable" }, 503, { "retry-after": "5" });
  }
  if (!row) return notFound();
  let object;
  try {
    object = await env.MEDIA.get(row.r2_key);
  } catch (error) {
    console.error("media object read failed", error && error.message);
    return json({ error: "media_storage_unavailable" }, 503, { "retry-after": "5" });
  }
  if (!object) return notFound();
  return new Response(request.method === "HEAD" ? null : object.body, { headers: {
    "content-type": row.mime_type,
    "cache-control": "public, max-age=31536000, immutable",
    "x-content-type-options": "nosniff",
    ...(object.httpEtag ? { etag: object.httpEtag } : {})
  } });
}

async function serveAsset(env, pathname, request) {
  const url = new URL(request.url);
  url.pathname = pathname;
  url.search = "";
  return env.ASSETS.fetch(new Request(url, request));
}

// Inject the tenant slug from the Worker route rather than making the page
// infer it from a potentially rewritten/static asset URL such as /menu.
async function serveRestaurantMenu(env, request, slug, demoTheme = null) {
  // Cloudflare Assets canonicalizes /menu.html to /menu; request the
  // canonical asset path internally so the browser stays on /<restaurant-slug>.
  const response = await serveAsset(env, "/menu", request);
  if (!response.ok || request.method === "HEAD") return response;

  const html = await response.text();
  const bootstrap = `<script>window.__QR_MENU_SLUG__=${JSON.stringify(slug)};${demoTheme ? `window.__QR_MENU_DEMO_THEME__=${JSON.stringify(demoTheme)};` : ""}</script>`;
  const headClose = html.toLowerCase().indexOf("</head>");
  const body = headClose >= 0
    ? html.slice(0, headClose) + bootstrap + html.slice(headClose)
    : bootstrap + html;

  const headers = new Headers(response.headers);
  headers.set("content-type", "text/html; charset=utf-8");
  headers.set("cache-control", "no-store");
  headers.delete("content-length");
  headers.delete("etag");
  return new Response(body, { status: response.status, headers });
}

async function routeRequest(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (path === "/api/auth/login" || path === "/api/auth/logout" || path === "/api/auth/me" || path === "/api/auth/password") {
      return handleAuth(request, env, path);
    }
    if (path === "/api/owner" || path.startsWith("/api/owner/")) {
      return handleOwner(request, env, path);
    }

    if (path === "/api/admin" || path.startsWith("/api/admin/")) {
      return handleAdmin(request, env, path);
    }

    const analyticsRoute = /^\/api\/public\/([a-z0-9-]+)\/analytics$/.exec(path);
    if (analyticsRoute) return recordMenuEvent(request, env, analyticsRoute[1]);
    if (request.method !== "GET" && request.method !== "HEAD") {
      return json({ error: "method_not_allowed" }, 405, { allow: "GET, HEAD" });
    }

    if (/^\/commercial-preview\/(luxury|minimal|modern|warm|cartel|bistro)\.png$/.test(path)) return env.ASSETS.fetch(request);
    const demoPhotoRoute = /^\/commercial-demo-photos\/dish-([1-6])\.jpg$/.exec(path);
    if (demoPhotoRoute) {
      const asset = await env.ASSETS.fetch(request);
      if (asset.ok && asset.headers.get("content-type")?.startsWith("image/")) return asset;
      return Response.redirect(commercialPhotos[Number(demoPhotoRoute[1])-1], 302);
    }
    const publicDemoRoute = /^\/api\/platform\/demo\/(luxury|minimal|modern|warm|cartel|bistro)$/.exec(path);
    if (publicDemoRoute) return json(commercialDemo(publicDemoRoute[1]));
    const demoPageRoute = /^\/platform\/demo\/(luxury|minimal|modern|warm|cartel|bistro)$/.exec(path);
    if (demoPageRoute) return serveRestaurantMenu(env, request, "commercial-demo-" + demoPageRoute[1], demoPageRoute[1]);

    if (path === "/api/platform/contact") {
      const whatsapp = String(env.PUBLIC_WHATSAPP || "").replace(/^\+/, "");
      const instagram = String(env.PUBLIC_INSTAGRAM || "").replace(/^@/, "");
      return json({
        whatsapp: /^[1-9][0-9]{6,14}$/.test(whatsapp) ? whatsapp : null,
        instagram: /^[A-Za-z0-9._]{1,30}$/.test(instagram) ? instagram : null,
        demo_run: /^\d{1,20}$/.test(String(env.PUBLIC_DEMO_RUN || "")) ? String(env.PUBLIC_DEMO_RUN) : null
      });
    }

    if (path === "/api/health") {
      let database = "unavailable";
      if (env.DB) {
        try { await env.DB.prepare("SELECT 1 AS ok").first(); database = "connected"; } catch { database = "error"; }
      }
      const ok = database === "connected";
      return json({ ok, service: "qr-menu-platform", version: 2, database, media: env.MEDIA ? "configured" : "unavailable" }, ok ? 200 : 503);
    }

    const parts = path.split("/").filter(Boolean);
    if (parts.length === 3 && parts[0] === "media") return serveMedia(request, env, parts[1], parts[2]);
    if (parts.length === 4 && parts[0] === "api" && parts[1] === "public" && parts[3] === "menu") {
      const slug = parts[2];

      if (env.DB) {
        try {
        let row = await env.DB.prepare(
          "SELECT ms.menu_json, r.template_key, r.cart_enabled, r.analytics_level, r.plan_key, r.offer_version, r.brand_subtitle, r.brand_accent, r.brand_logo FROM menu_snapshots ms INNER JOIN restaurants r ON r.id = ms.restaurant_id WHERE r.slug = ? AND r.is_active = 1 LIMIT 1"
        ).bind(slug).first();
        // Older restaurants may predate snapshot creation. Rebuild the missing
        // public snapshot from their tenant-scoped D1 records on first request.
        if (!row) {
          const restaurant = await env.DB.prepare(
            "SELECT r.id FROM restaurants r WHERE r.slug = ?1 AND r.is_active = 1 LIMIT 1"
          ).bind(slug).first();
          if (!restaurant) return notFound();
          await env.DB.batch([snapshotStatement(env.DB, restaurant.id)]);
          row = await env.DB.prepare(
            "SELECT ms.menu_json, r.template_key, r.cart_enabled, r.analytics_level, r.plan_key, r.offer_version, r.brand_subtitle, r.brand_accent, r.brand_logo FROM menu_snapshots ms INNER JOIN restaurants r ON r.id = ms.restaurant_id WHERE r.slug = ?1 AND r.is_active = 1 LIMIT 1"
          ).bind(slug).first();
        }
        if (!row) return notFound();

        // Repair an empty/stale snapshot when the tenant has categories that
        // should be public. This is safe: the snapshot is rebuilt from the
        // restaurant-scoped source tables and the usual visibility flags.
        let snapshotIsEmpty = false;
        try {
          const parsed = JSON.parse(row.menu_json);
          snapshotIsEmpty = !Array.isArray(parsed.sections) || parsed.sections.length === 0;
        } catch {
          snapshotIsEmpty = true;
        }
        if (snapshotIsEmpty) {
          const repairTarget = await env.DB.prepare(
            "SELECT r.id FROM restaurants r WHERE r.slug = ?1 AND r.is_active = 1 LIMIT 1"
          ).bind(slug).first();
          if (repairTarget) {
            const visible = await env.DB.prepare(
              "SELECT COUNT(*) AS count FROM categories WHERE restaurant_id = ?1 AND is_visible = 1"
            ).bind(repairTarget.id).first();
            if (visible?.count > 0) {
              await env.DB.batch([snapshotStatement(env.DB, repairTarget.id)]);
              row = await env.DB.prepare(
                "SELECT ms.menu_json, r.template_key, r.cart_enabled, r.analytics_level, r.plan_key, r.offer_version, r.brand_subtitle, r.brand_accent, r.brand_logo FROM menu_snapshots ms INNER JOIN restaurants r ON r.id = ms.restaurant_id WHERE r.slug = ?1 AND r.is_active = 1 LIMIT 1"
              ).bind(slug).first();
            }
          }
        }
        if (!row) return notFound();
        let publicMenu;
        try {
          publicMenu = JSON.parse(row.menu_json);
        } catch {
          return json({ error: "invalid_menu_snapshot" }, 500);
        }
        if (publicMenu.restaurant && typeof publicMenu.restaurant === "object") {
          // Keep older snapshots compatible while exposing the live tenant theme.
          publicMenu.restaurant.template_key = row.template_key || publicMenu.restaurant.template_key || "minimal";
          publicMenu.restaurant.cart_enabled = row.cart_enabled === 1;
          publicMenu.restaurant.analytics_level = analyticsLevel(row.analytics_level);
          delete publicMenu.restaurant.branding;
          const branding=brandingFor(row);if(branding&&(branding.subtitle||branding.accent||branding.logo))publicMenu.restaurant.branding=branding;
        }
        return json(publicMenu, 200, { "x-content-type-options": "nosniff" });
        } catch (error) {
          console.error("public menu read failed", error && error.message);
          return json({ error: "database_unavailable" }, 503, { "retry-after": "5" });
        }
      }

      // Temporary static fallback until the D1 database is provisioned.
      if (slug !== "cartel") return notFound();
      const response = await serveAsset(env, "/menus/cartel.json", request);
      if (!response.ok) return notFound();

      return new Response(response.body, {
        status: 200,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff"
        }
      });
    }

    if (path === "/menus/cartel.json") {
      return serveAsset(env, path, request);
    }

    if (path === "/" || path === "/cartel") {
      return serveAsset(env, "/index.html", request);
    }

    // Use the canonical asset path to avoid redirecting outside the Worker header wrapper.
    if (path === "/restaurant-hero.webp" || path === "/favicon.svg") return serveAsset(env, path, request);
    if (path === "/platform/info") return serveAsset(env, "/platform-info", request);
    const legalPaths = {"/legal/privacy":"/legal-privacy","/legal/terms":"/legal-terms","/legal/payment":"/legal-payment","/legal/refunds":"/legal-refunds","/legal/consent":"/legal-consent","/legal/cookies":"/legal-cookies"};
    if (Object.hasOwn(legalPaths,path)) return serveAsset(env, legalPaths[path], request);
    if (path === "/platform-admin") return serveAsset(env, "/platform-admin.html", request);
    if (path === "/login") return serveAsset(env, "/login.html", request);
    if (path === "/dashboard") return serveAsset(env, "/dashboard.html", request);

    if (path === "/demo") {
      return serveAsset(env, "/demo/index.html", request);
    }

    // Every active non-Cartel restaurant gets the shared public menu template.
    if (parts.length === 1 && /^[a-z0-9][a-z0-9-]{0,46}[a-z0-9]$/.test(parts[0])) {
      if (!env.DB) return notFound();
      let restaurant;
      try {
        restaurant = await env.DB.prepare(
          "SELECT id FROM restaurants WHERE slug = ?1 AND is_active = 1 LIMIT 1"
        ).bind(parts[0]).first();
      } catch (error) {
        console.error("restaurant page lookup failed", error && error.message);
        return json({ error: "database_unavailable" }, 503, { "retry-after": "5" });
      }
      if (!restaurant) return notFound();
      return serveRestaurantMenu(env, request, parts[0]);
    }

    return notFound();
}

export default {
  async fetch(request, env) {
    const response = await routeRequest(request, env);
    const headers = new Headers(response.headers);
    headers.set("x-content-type-options", "nosniff");
    headers.set("x-frame-options", "DENY");
    headers.set("referrer-policy", "strict-origin-when-cross-origin");
    headers.set("permissions-policy", "camera=(), microphone=(), geolocation=()");
    headers.set("content-security-policy", "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://images.unsplash.com; connect-src 'self'; font-src 'self' data:");
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers
    });
  }
};
