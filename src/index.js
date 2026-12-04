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
  return Boolean(configuredKey) &&
    request.headers.get("authorization") === "Bearer " + configuredKey;
}

async function readJson(request) {
  try {
    const body = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return { error: "invalid_body" };
    }
    return { body };
  } catch {
    return { error: "invalid_json" };
  }
}

async function refreshMenu(env, restaurantId) {
  const restaurant = await env.DB.prepare(
    "SELECT slug, name, currency FROM restaurants WHERE id = ? AND is_active = 1"
  ).bind(restaurantId).first();

  if (!restaurant) return;

  const categories = await env.DB.prepare(
    "SELECT id, title, group_key FROM categories WHERE restaurant_id = ? AND is_visible = 1 ORDER BY sort_order, created_at"
  ).bind(restaurantId).all();

  const sections = [];
  for (const category of categories.results || []) {
    const dishes = await env.DB.prepare(
      "SELECT name, price, weight, description, tag FROM dishes WHERE restaurant_id = ? AND category_id = ? AND is_available = 1 ORDER BY sort_order, created_at"
    ).bind(restaurantId, category.id).all();

    sections.push({
      id: category.id,
      title: category.title,
      group: category.group_key,
      items: (dishes.results || []).map(dish => {
        const hasDetails = dish.weight !== null || dish.description !== null || dish.tag !== null;
        const item = [dish.name];
        if (dish.price !== null) {
          item.push(Number.isFinite(Number(dish.price)) ? Number(dish.price) : dish.price);
        } else if (hasDetails) {
          item.push("");
        }
        if (hasDetails) item.push(dish.weight || "");
        if (dish.description !== null || dish.tag !== null) {
          item.push(dish.description || "");
        }
        if (dish.tag !== null) item.push(dish.tag);
        return item;
      })
    });
  }

  const menu = {
    restaurant: {
      id: restaurant.slug,
      name: restaurant.name,
      currency: restaurant.currency
    },
    sections
  };

  await env.DB.prepare(
    "INSERT INTO menu_snapshots (restaurant_id, version, menu_json, updated_at) VALUES (?, 1, ?, CURRENT_TIMESTAMP) ON CONFLICT(restaurant_id) DO UPDATE SET version = version + 1, menu_json = excluded.menu_json, updated_at = CURRENT_TIMESTAMP"
  ).bind(restaurantId, JSON.stringify(menu)).run();
}

async function createRestaurant(request, env) {
  if (!env.DB) return json({ error: "database_unavailable" }, 503);
  const parsed = await readJson(request);
  if (parsed.error) return json({ error: parsed.error }, 400);

  const body = parsed.body;
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const slug = typeof body.slug === "string" ? body.slug.trim().toLowerCase() : "";
  const currency = typeof body.currency === "string" && body.currency.trim()
    ? body.currency.trim().slice(0, 8)
    : "₺";
  const requestedTimezone = typeof body.timezone === "string" && body.timezone.trim()
    ? body.timezone.trim()
    : "Europe/Istanbul";
  let timezone;
  try {
    timezone = new Intl.DateTimeFormat("en-US", { timeZone: requestedTimezone })
      .resolvedOptions().timeZone;
  } catch {
    return json({ error: "invalid_timezone" }, 400);
  }

  if (name.length < 2 || name.length > 100) {
    return json({ error: "invalid_name", message: "Name must be 2–100 characters." }, 400);
  }
  if (!/^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])$/.test(slug)) {
    return json({ error: "invalid_slug", message: "Slug must be 2–48 lowercase letters, numbers or hyphens." }, 400);
  }

  const id = crypto.randomUUID();
  const menu = { restaurant: { id: slug, name, currency }, sections: [] };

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
    if (/unique|constraint/i.test(message)) return json({ error: "slug_already_exists" }, 409);
    return json({ error: "database_error" }, 500);
  }

  return json({
    ok: true,
    restaurant: { id, slug, name, currency, timezone },
    menu_url: "/api/public/" + slug + "/menu",
    menu
  }, 201);
}

async function createCategory(request, env, restaurant) {
  const parsed = await readJson(request);
  if (parsed.error) return json({ error: parsed.error }, 400);
  const body = parsed.body;
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const group = body.group === "bar" || body.group_key === "bar" ? "bar" : "kitchen";
  const sortOrder = Number.isInteger(body.sort_order) ? body.sort_order : 0;

  if (title.length < 1 || title.length > 80) {
    return json({ error: "invalid_title" }, 400);
  }

  const id = crypto.randomUUID();
  try {
    await env.DB.prepare(
      "INSERT INTO categories (id, restaurant_id, title, group_key, sort_order) VALUES (?, ?, ?, ?, ?)"
    ).bind(id, restaurant.id, title, group, sortOrder).run();
    await refreshMenu(env, restaurant.id);
  } catch {
    return json({ error: "database_error" }, 500);
  }

  return json({ ok: true, category: { id, title, group, sort_order: sortOrder } }, 201);
}

async function createDish(request, env, restaurant, categoryId) {
  const category = await env.DB.prepare(
    "SELECT id FROM categories WHERE id = ? AND restaurant_id = ?"
  ).bind(categoryId, restaurant.id).first();
  if (!category) return notFound();

  const parsed = await readJson(request);
  if (parsed.error) return json({ error: parsed.error }, 400);
  const body = parsed.body;
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (name.length < 1 || name.length > 120) return json({ error: "invalid_name" }, 400);

  const price = body.price === undefined || body.price === null || body.price === ""
    ? null : String(body.price).slice(0, 24);
  const weight = typeof body.weight === "string" ? body.weight.trim().slice(0, 40) : null;
  const description = typeof body.description === "string" ? body.description.trim().slice(0, 500) : null;
  const tag = typeof body.tag === "string" ? body.tag.trim().slice(0, 40) : null;
  const sortOrder = Number.isInteger(body.sort_order) ? body.sort_order : 0;
  const id = crypto.randomUUID();

  try {
    await env.DB.prepare(
      "INSERT INTO dishes (id, restaurant_id, category_id, name, price, weight, description, tag, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(id, restaurant.id, categoryId, name, price, weight, description, tag, sortOrder).run();
    await refreshMenu(env, restaurant.id);
  } catch {
    return json({ error: "database_error" }, 500);
  }

  return json({
    ok: true,
    dish: { id, category_id: categoryId, name, price, weight, description, tag, sort_order: sortOrder }
  }, 201);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (path === "/api/health") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return json({ error: "method_not_allowed" }, 405, { allow: "GET, HEAD" });
      }

      let database = "not_configured";
      if (env.DB) {
        try {
          await env.DB.prepare("SELECT 1 AS ok").first();
          database = "connected";
        } catch {
          database = "error";
        }
      }

      const ok = database !== "error";
      return json({
        ok,
        service: "qr-menu-platform",
        version: 1,
        database
      }, ok ? 200 : 503);
    }

    if (path.startsWith("/api/admin/")) {
      if (!isAuthorized(request, env)) return json({ error: "unauthorized" }, 401);
      if (!env.DB) return json({ error: "database_unavailable" }, 503);

      if (path === "/api/admin/restaurants" && request.method === "POST") {
        return createRestaurant(request, env);
      }

      const categoryMatch = path.match(/^\/api\/admin\/restaurants\/([a-z0-9-]+)\/categories$/);
      if (categoryMatch && request.method === "POST") {
        const restaurant = await env.DB.prepare(
          "SELECT id FROM restaurants WHERE slug = ? AND is_active = 1"
        ).bind(categoryMatch[1]).first();
        if (!restaurant) return notFound();
        return createCategory(request, env, restaurant);
      }

      const dishMatch = path.match(/^\/api\/admin\/restaurants\/([a-z0-9-]+)\/categories\/([a-f0-9-]+)\/dishes$/i);
      if (dishMatch && request.method === "POST") {
        const restaurant = await env.DB.prepare(
          "SELECT id FROM restaurants WHERE slug = ? AND is_active = 1"
        ).bind(dishMatch[1]).first();
        if (!restaurant) return notFound();
        return createDish(request, env, restaurant, dishMatch[2]);
      }

      return notFound();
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

        if (row) {
          return new Response(row.menu_json, {
            status: 200,
            headers: {
              "content-type": "application/json; charset=utf-8",
              "cache-control": "no-store",
              "x-content-type-options": "nosniff"
            }
          });
        }
      }

      // Keep the existing CARTEL menu available until it is imported into D1.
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

    if (path === "/menus/cartel.json") return serveAsset(env, path, request);
    if (path === "/" || path === "/cartel") return serveAsset(env, "/index.html", request);
    if (path === "/demo") return serveAsset(env, "/demo/index.html", request);
    if (parts.length === 1 && /^[a-z0-9-]+$/.test(parts[0])) return notFound();

    return notFound();
  }
};
