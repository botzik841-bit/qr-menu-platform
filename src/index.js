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

async function serveAsset(env, pathname, request) {
  const url = new URL(request.url);
  url.pathname = pathname;
  url.search = "";
  return env.ASSETS.fetch(new Request(url, request));
}

function isAuthorized(request, env) {
  const configuredKey = env.ADMIN_API_KEY;
  if (!configuredKey) return false;
  return request.headers.get("authorization") === `Bearer ${configuredKey}`;
}

async function createRestaurant(request, env) {
  if (!env.DB) return json({ error: "database_unavailable" }, 503);
  if (!isAuthorized(request, env)) return json({ error: "unauthorized" }, 401);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {\n    return json({ error: "invalid_body" }, 400);\n  }\n\n  const name = typeof body.name === "string" ? body.name.trim() : "";
  const slug = typeof body.slug === "string" ? body.slug.trim().toLowerCase() : "";
  const currency = typeof body.currency === "string" && body.currency.trim()
    ? body.currency.trim().slice(0, 8)
    : "₺";
  const timezone = typeof body.timezone === "string" && body.timezone.trim()
    ? body.timezone.trim().slice(0, 64)
    : "Europe/Istanbul";

  if (name.length < 2 || name.length > 100) {
    return json({ error: "invalid_name", message: "Name must be 2–100 characters." }, 400);
  }
  if (!/^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])$/.test(slug)) {
    return json({ error: "invalid_slug", message: "Slug must be 2–48 lowercase letters, numbers or hyphens." }, 400);
  }

  const id = crypto.randomUUID();
  const menu = {
    restaurant: { id: slug, name, currency },
    sections: []
  };

  try {
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO restaurants (id, slug, name, currency, timezone) VALUES (?, ?, ?, ?, ?)"
      ).bind(id, slug, name, currency, timezone),
      env.DB.prepare(
        "INSERT INTO menu_snapshots (restaurant_id, version, menu_json) VALUES (?, 1, ?)"
      ).bind(id, JSON.stringify(menu))
    ]);
  } catch (error) {
    const message = String(error?.message || "");
    if (/unique|constraint/i.test(message)) {
      return json({ error: "slug_already_exists" }, 409);
    }
    return json({ error: "database_error" }, 500);
  }

  return json({
    ok: true,
    restaurant: { id, slug, name, currency, timezone },
    menu_url: `/api/public/${slug}/menu`,
    menu
  }, 201);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\\/+$/, "") || "/";

    if (path === "/api/health") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return json({ error: "method_not_allowed" }, 405, { allow: "GET, HEAD" });
      }
      return json({ ok: true, service: "qr-menu-platform", version: 1 });
    }

    if (path === "/api/admin/restaurants") {
      if (request.method !== "POST") {
        return json({ error: "method_not_allowed" }, 405, { allow: "POST" });
      }
      return createRestaurant(request, env);
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      return json({ error: "method_not_allowed" }, 405, { allow: "GET, HEAD" });
    }

    const parts = path.split("/").filter(Boolean);
    if (parts.length === 4 && parts[0] === "api" && parts[1] === "public" && parts[3] === "menu") {
      const slug = parts[2];

      if (env.DB) {
        const row = await env.DB.prepare(
          "SELECT ms.menu_json FROM menu_snapshots ms INNER JOIN restaurants r ON r.id = ms.restaurant_id WHERE r.slug = ? AND r.is_active = 1 LIMIT 1"
        ).bind(slug).first();
        if (!row) return notFound();
        return new Response(row.menu_json, {
          status: 200,
          headers: {
            "content-type": "application/json; charset=utf-8",
            "cache-control": "no-store",
            "x-content-type-options": "nosniff"
          }
        });
      }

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

    if (path === "/demo") {
      return serveAsset(env, "/demo/index.html", request);
    }

    if (parts.length === 1 && /^[a-z0-9-]+$/.test(parts[0])) return notFound();

    return notFound();
  }
};
