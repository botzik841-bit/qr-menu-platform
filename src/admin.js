import { BodyTooLarge, readBoundedText, readBoundedBytes } from "./request-body.js";
import { snapshotStatement } from "./snapshot.js";
import { hashPassword } from "./auth.js";
import { getPlan, rowPlan, dbPlanKey } from "./plans.js";
import { listRestaurants, restaurantBilling, recordPayment } from "./billing.js";

// ---------- Settings ----------
const MAX_BODY_BYTES = 256 * 1024;
const MAX_CATEGORIES_PER_IMPORT = 50;
const MAX_DISHES_PER_REQUEST = 300;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,46}[a-z0-9]$/;      // 2..48, matches the CHECK in 0001_init.sql
const CATEGORY_ID_RE = /^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$/; // 2..40
const TEMPLATE_RE = /^[a-z0-9-]{1,32}$/;
const GROUPS = new Set(["kitchen", "bar"]);                // CHECK on categories.group_key
const RESERVED_SLUGS = new Set([
  "api", "admin", "demo", "media", "t", "assets", "static", "login", "logout",
  "favicon.ico", "robots.txt", "sitemap.xml", "index.html", "menus", "health",
  // Canonical static asset paths and system pages must never become restaurant QR URLs.
  "dashboard", "platform-admin", "platform-info", "menu", "index", "cartel", "price-list"
]);
// Cartel's snapshot contains subheadings, `tiers` and `note`, which the current tables cannot store.
// Rebuilding it from tables would silently lose them, so API writes to it are refused.
const SNAPSHOT_LOCKED_SLUGS = new Set(["cartel"]);

class HttpError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message || code);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...headers
    }
  });
}

// ---------- Authentication (platform admin, stage 1) ----------
async function sha256(text) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

// Constant-time comparison: compare fixed-length SHA-256 digests, so neither length nor content leaks via timing.
async function safeEqual(a, b) {
  const [x, y] = await Promise.all([sha256(a), sha256(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

async function requireAdmin(request, env) {
  const secret = env.ADMIN_TOKEN;
  if (typeof secret !== "string" || secret.length < 32) {
    // Fail closed: without a strong secret the admin API does not exist.
    throw new HttpError(503, "admin_disabled", "Admin API is not configured");
  }
  const match = /^Bearer ([\x21-\x7e]{1,512})$/.exec(request.headers.get("authorization") || "");
  if (!match || !(await safeEqual(match[1], secret))) {
    const limiter = env.ADMIN_AUTH_RATE_LIMITER;
    if (!limiter || typeof limiter.limit !== "function") {
      throw new HttpError(503, "admin_rate_limit_unavailable", "Admin authentication protection is not configured");
    }
    let allowed;
    try {
      const ip = request.headers.get("cf-connecting-ip") || "unknown";
      allowed = await limiter.limit({ key: ip });
    } catch {
      throw new HttpError(503, "admin_rate_limit_unavailable", "Admin authentication protection is unavailable");
    }
    if (!allowed?.success) {
      throw new HttpError(429, "too_many_attempts", "Too many failed admin authentication attempts", {
        headers: { "retry-after": "60" }
      });
    }
    throw new HttpError(401, "unauthorized", "Missing or invalid credentials", {
      headers: { "www-authenticate": 'Bearer realm="admin"' }
    });
  }
}

// ---------- Validation ----------
async function readJsonObject(request) {
  const type = (request.headers.get("content-type") || "").toLowerCase();
  if (!type.startsWith("application/json")) {
    throw new HttpError(415, "unsupported_media_type", "Content-Type must be application/json");
  }
  if (Number(request.headers.get("content-length") || 0) > MAX_BODY_BYTES) {
    throw new HttpError(413, "payload_too_large", `Body must be at most ${MAX_BODY_BYTES} bytes`);
  }
  let text;
  try{text=await readBoundedText(request,MAX_BODY_BYTES);}
  catch(error){if(error instanceof BodyTooLarge)throw new HttpError(413,"payload_too_large",`Body must be at most ${MAX_BODY_BYTES} bytes`);throw new HttpError(400,"invalid_json","Body is not valid UTF-8");}
  let data;
  try { data = JSON.parse(text); } catch { throw new HttpError(400, "invalid_json", "Body is not valid JSON"); }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new HttpError(422, "validation_failed", "Body must be a JSON object");
  }
  return data;
}

const invalid = (field, message) => new HttpError(422, "validation_failed", message, { field });
const CONTROL_CHARS = /[\u0000-\u0008\u000b-\u001f\u007f]/; // newline (\n) is allowed

function text(value, field, { max, required = false, nullable = true } = {}) {
  if (value === undefined || value === null || value === "") {
    if (required) throw invalid(field, `${field} is required`);
    return nullable ? null : "";
  }
  if (typeof value !== "string") throw invalid(field, `${field} must be a string`);
  const v = value.trim();
  if (required && !v) throw invalid(field, `${field} is required`);
  if (v.length > max) throw invalid(field, `${field} must be at most ${max} characters`);
  if (CONTROL_CHARS.test(v)) throw invalid(field, `${field} contains control characters`);
  return v || null;
}

// price is stored as TEXT: whole-number prices ("370") and free text ("200 / 250", "300 ₽ / час") are both used by Cartel.
function price(value, field) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value === "number") {
    if (!Number.isInteger(value) || value < 0 || value > 1_000_000) throw invalid(field, `${field} must be an integer 0..1000000`);
    return String(value);
  }
  return text(value, field, { max: 40 });
}

function slugOf(value) {
  if (typeof value !== "string" || !SLUG_RE.test(value)) {
    throw invalid("slug", "slug must be 2-48 chars: lowercase latin letters, digits, hyphen; no hyphen at start/end");
  }
  if (RESERVED_SLUGS.has(value)) throw new HttpError(409, "slug_reserved", "This slug is reserved");
  return value;
}

function categoryInput(raw, index, prefix = "category") {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw invalid(`${prefix}`, `${prefix} must be an object`);
  const id = raw.id;
  if (typeof id !== "string" || !CATEGORY_ID_RE.test(id)) {
    throw invalid(`${prefix}.id`, "id must be 2-40 chars: lowercase latin letters, digits, hyphen");
  }
  const group = raw.group === undefined ? "kitchen" : raw.group;
  if (!GROUPS.has(group)) throw invalid(`${prefix}.group`, 'group must be "kitchen" or "bar"');
  return { id, title: text(raw.title, `${prefix}.title`, { max: 80, required: true }), group };
}

function dishInput(raw, field) {
  // accepts object form {name, price, weight, description, tag} or the cartel.json array form [name, price, weight, description, tag]
  let o = raw;
  if (Array.isArray(raw)) o = { name: raw[0], price: raw[1], weight: raw[2], description: raw[3], tag: raw[4] };
  else if (!raw || typeof raw !== "object") throw invalid(field, "dish must be an object or an array");
  if (typeof o.sub === "string") {
    throw new HttpError(422, "unsupported_item", "Subheadings ({sub}) are not supported by the current schema", { field });
  }
  return {
    name: text(o.name, `${field}.name`, { max: 120, required: true }),
    price: price(o.price, `${field}.price`),
    weight: text(o.weight, `${field}.weight`, { max: 40 }),
    description: text(o.description, `${field}.description`, { max: 500 }),
    tag: text(o.tag, `${field}.tag`, { max: 30 })
  };
}

// ---------- Data helpers ----------
async function findRestaurant(env, slug) {
  const row = await env.DB.prepare("SELECT id, slug FROM restaurants WHERE slug = ?1 AND is_active = 1").bind(slug).first();
  if (!row) throw new HttpError(404, "restaurant_not_found", "Restaurant not found");
  if (SNAPSHOT_LOCKED_SLUGS.has(row.slug)) {
    throw new HttpError(409, "snapshot_locked", "This restaurant's snapshot has content the tables cannot store; API writes are disabled");
  }
  return row;
}

const dishInsert = (db, restaurantId, categoryId, dish, order) =>
  db.prepare(
    `INSERT INTO dishes (id, restaurant_id, category_id, name, price, weight, description, tag, sort_order)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`
  ).bind(`d_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`, restaurantId, categoryId, dish.name, dish.price, dish.weight, dish.description, dish.tag, order);

const categoryInsert = (db, restaurantId, c, order) =>
  db.prepare("INSERT INTO categories (id, restaurant_id, title, group_key, sort_order) VALUES (?1, ?2, ?3, ?4, ?5)")
    .bind(c.id, restaurantId, c.title, c.group, order);

const isUnique = (err) => /UNIQUE constraint failed/i.test(String(err && err.message));

// ---------- Handlers ----------
async function onboardRestaurant(request, env) {
  const body = await readJsonObject(request);
  const slug = slugOf(body.slug);
  const name = text(body.name, "name", { max: 80, required: true });
  const version=body.offer_version===undefined?1:body.offer_version;
  const plan=getPlan(body.plan_key===undefined?(version===3?"free":"start"):body.plan_key,version);
  if(!plan)throw invalid("plan_key","Invalid plan or offer version");
  const templateKey = body.template_key === undefined ? "minimal" : body.template_key;
  if (typeof templateKey !== "string" || !TEMPLATE_RE.test(templateKey)) throw invalid("template_key", "template_key must match [a-z0-9-]{1,32}");
  if(version===3&&(!["minimal","luxury","modern","warm","cartel","bistro"].includes(templateKey)||(plan.plan_key==="free"&&templateKey!=="minimal")))throw invalid("template_key","FREE includes only Minimal; choose a permitted design");
  const currency = body.currency === undefined ? "₺" : text(body.currency, "currency", { max: 8, required: true });
  const timezone = body.timezone === undefined ? "Europe/Istanbul" : body.timezone;
  try { new Intl.DateTimeFormat("en", { timeZone: timezone }); } catch { throw invalid("timezone", "timezone must be a valid IANA zone, e.g. Europe/Istanbul"); }

  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw invalid("email", "A valid email is required");
  if (password.length < 12 || password.length > 200) throw invalid("password", "Password must be 12-200 characters");

  const existing = await env.DB.prepare("SELECT id, is_active FROM users WHERE email = ?1 LIMIT 1").bind(email).first();
  if (existing && !existing.is_active) throw new HttpError(409, "account_inactive", "This user account is inactive");
  const accountExisting = Boolean(existing);
  const userId = existing?.id || crypto.randomUUID();
  const restaurantId = crypto.randomUUID();
  const statements = [
    env.DB.prepare("INSERT INTO restaurants (id, slug, name, template_key, currency, timezone, plan_key, cart_enabled, analytics_level, offer_version) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)")
      .bind(restaurantId, slug, name, templateKey, currency, timezone, dbPlanKey(plan), Number(plan.cart_enabled), plan.analytics_level, version),
    snapshotStatement(env.DB, restaurantId)
  ];
  if (!existing) {
    const passwordData = await hashPassword(password);
    statements.push(env.DB.prepare("INSERT INTO users (id, email, password_hash, password_salt, password_iterations) VALUES (?1, ?2, ?3, ?4, ?5)")
      .bind(userId, email, passwordData.password_hash, passwordData.password_salt, passwordData.password_iterations));
  }
  statements.push(env.DB.prepare("INSERT INTO restaurant_users (restaurant_id, user_id, role) VALUES (?1, ?2, 'owner')")
    .bind(restaurantId, userId));
  try {
    await env.DB.batch(statements);
  } catch (err) {
    if (isUnique(err)) throw new HttpError(409, "slug_taken", "A restaurant with this slug already exists");
    throw err;
  }
  return json({
    ok: true,
    restaurant: { id: restaurantId, slug, name, template_key: templateKey, currency, timezone, is_active: true, ...plan },
    owner: { email, role: "owner", account_existing: accountExisting },
    public_menu_url: `/${slug}`
  }, 201, { location: `/api/admin/restaurants/${slug}` });
}

async function createRestaurant(request, env) {
  const body = await readJsonObject(request);
  const slug = slugOf(body.slug);
  const name = text(body.name, "name", { max: 80, required: true });
  const version=body.offer_version===undefined?1:body.offer_version;
  const plan=getPlan(body.plan_key===undefined?(version===3?"free":"start"):body.plan_key,version);
  if(!plan)throw invalid("plan_key","Invalid plan or offer version");
  const templateKey = body.template_key === undefined ? "minimal" : body.template_key;
  if (typeof templateKey !== "string" || !TEMPLATE_RE.test(templateKey)) throw invalid("template_key", "template_key must match [a-z0-9-]{1,32}");
  if(version===3&&(!["minimal","luxury","modern","warm","cartel","bistro"].includes(templateKey)||(plan.plan_key==="free"&&templateKey!=="minimal")))throw invalid("template_key","FREE includes only Minimal; choose a permitted design");
  const currency = body.currency === undefined ? "₺" : text(body.currency, "currency", { max: 8, required: true });
  const timezone = body.timezone === undefined ? "Europe/Istanbul" : body.timezone;
  try { new Intl.DateTimeFormat("en", { timeZone: timezone }); } catch { throw invalid("timezone", "timezone must be a valid IANA zone, e.g. Europe/Istanbul"); }

  const id = crypto.randomUUID();
  try {
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO restaurants (id, slug, name, template_key, currency, timezone, plan_key, cart_enabled, analytics_level, offer_version) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)"
      ).bind(id, slug, name, templateKey, currency, timezone, dbPlanKey(plan), Number(plan.cart_enabled), plan.analytics_level, version),
      snapshotStatement(env.DB, id) // empty-but-valid snapshot, so /api/public/:slug/menu answers 200 right away
    ]);
  } catch (err) {
    if (isUnique(err)) throw new HttpError(409, "slug_taken", "A restaurant with this slug already exists");
    throw err;
  }
  return json({
    restaurant: { id, slug, name, template_key: templateKey, currency, timezone, is_active: true, ...plan },
    public_menu_url: `/${slug}`
  }, 201, { location: `/api/admin/restaurants/${slug}` });
}

async function setRestaurantStatus(request, env, slug) {
  const body = await readJsonObject(request);
  if (typeof body.is_active !== "boolean") {
    throw invalid("is_active", "is_active must be a boolean");
  }
  const restaurant = await env.DB.prepare(
    "SELECT id, is_active FROM restaurants WHERE slug = ?1 LIMIT 1"
  ).bind(slug).first();
  if (!restaurant) throw new HttpError(404, "restaurant_not_found", "Restaurant not found");

  // Deactivation is reversible: retain tenant records, media objects, memberships and sessions.
  // Existing owner sessions cannot access the tenant while inactive because owner routes
  // consistently require restaurants.is_active = 1.
  if (Boolean(restaurant.is_active) !== body.is_active) {
    await env.DB.prepare("UPDATE restaurants SET is_active = ?1 WHERE id = ?2")
      .bind(body.is_active ? 1 : 0, restaurant.id).run();
  }
  return json({ ok: true, restaurant: slug, is_active: body.is_active });
}

async function createOwner(request, env, slug) {
  const restaurant = await env.DB.prepare("SELECT id, slug FROM restaurants WHERE slug = ?1 AND is_active = 1 LIMIT 1").bind(slug).first();
  if (!restaurant) throw new HttpError(404, "restaurant_not_found", "Restaurant not found");
  const body = await readJsonObject(request);
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw invalid("email", "A valid email is required");
  if (password.length < 12 || password.length > 200) throw invalid("password", "Password must be 12-200 characters");

  const existing = await env.DB.prepare("SELECT id, is_active FROM users WHERE email = ?1").bind(email).first();
  if (existing && !existing.is_active) throw new HttpError(409, "account_inactive", "This user account is inactive");
  const userId = existing?.id || crypto.randomUUID();
  const accountExisting = Boolean(existing);
  const membership = await env.DB.prepare(
    "SELECT role FROM restaurant_users WHERE restaurant_id = ?1 AND user_id = ?2 LIMIT 1"
  ).bind(restaurant.id, userId).first();
  if (membership) {
    if (membership.role === "owner") {
      return json({ ok: true, restaurant: slug, email, role: "owner", account_existing: accountExisting, already_assigned: true }, 200);
    }
    throw new HttpError(409, "membership_exists", "This user already has a different role for this restaurant");
  }

  const statements = [];
  if (!existing) {
    const passwordData = await hashPassword(password);
    statements.push(env.DB.prepare(
      "INSERT INTO users (id, email, password_hash, password_salt, password_iterations) VALUES (?1, ?2, ?3, ?4, ?5)"
    ).bind(userId, email, passwordData.password_hash, passwordData.password_salt, passwordData.password_iterations));
  }
  statements.push(env.DB.prepare(
    "INSERT INTO restaurant_users (restaurant_id, user_id, role) VALUES (?1, ?2, 'owner')"
  ).bind(restaurant.id, userId));

  try {
    // User creation and restaurant membership are committed together; no orphan account can remain.
    await env.DB.batch(statements);
  } catch (err) {
    if (isUnique(err)) throw new HttpError(409, "account_or_membership_exists", "The account or restaurant membership was created concurrently; retry the request");
    throw err;
  }
  return json({ ok: true, restaurant: slug, email, role: "owner", account_existing: accountExisting }, 201);
}
async function resetOwnerPassword(request, env, slug) {
  const restaurant = await env.DB.prepare("SELECT id FROM restaurants WHERE slug = ?1 AND is_active = 1 LIMIT 1").bind(slug).first();
  if (!restaurant) throw new HttpError(404, "restaurant_not_found", "Restaurant not found");
  const body = await readJsonObject(request);
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw invalid("email", "A valid email is required");
  if (password.length < 12 || password.length > 200) throw invalid("password", "Password must be 12-200 characters");
  const user = await env.DB.prepare("SELECT id, is_active FROM users WHERE email = ?1 LIMIT 1").bind(email).first();
  if (!user || !user.is_active) throw new HttpError(404, "owner_not_found", "Active user not found");
  const membership = await env.DB.prepare("SELECT role FROM restaurant_users WHERE restaurant_id = ?1 AND user_id = ?2 LIMIT 1").bind(restaurant.id, user.id).first();
  if (!membership || membership.role !== "owner") throw new HttpError(403, "not_restaurant_owner", "This user is not an owner of this restaurant");
  const passwordData = await hashPassword(password);
  await env.DB.batch([
    env.DB.prepare("UPDATE users SET password_hash = ?1, password_salt = ?2, password_iterations = ?3 WHERE id = ?4")
      .bind(passwordData.password_hash, passwordData.password_salt, passwordData.password_iterations, user.id),
    env.DB.prepare("DELETE FROM sessions WHERE user_id = ?1").bind(user.id)
  ]);
  return json({ ok: true, email, sessions_revoked: true });
}

async function createCategory(request, env, slug) {
  const restaurant = await findRestaurant(env, slug);
  const category = categoryInput(await readJsonObject(request), 0);
  const next = await env.DB.prepare("SELECT COALESCE(MAX(sort_order) + 1, 0) AS n FROM categories WHERE restaurant_id = ?1").bind(restaurant.id).first();
  try {
    await env.DB.batch([
      categoryInsert(env.DB, restaurant.id, category, next.n),
      snapshotStatement(env.DB, restaurant.id)
    ]);
  } catch (err) {
    if (isUnique(err)) throw new HttpError(409, "category_exists", "Category id already exists in this restaurant");
    throw err;
  }
  return json({ category: { ...category, sort_order: next.n } }, 201);
}

async function addDishes(request, env, slug, categoryId) {
  const restaurant = await findRestaurant(env, slug);
  const body = await readJsonObject(request);
  if (!Array.isArray(body.dishes) || body.dishes.length === 0) throw invalid("dishes", "dishes must be a non-empty array");
  if (body.dishes.length > MAX_DISHES_PER_REQUEST) throw invalid("dishes", `at most ${MAX_DISHES_PER_REQUEST} dishes per request`);
  const dishes = body.dishes.map((d, i) => dishInput(d, `dishes[${i}]`));

  const category = await env.DB.prepare("SELECT id FROM categories WHERE restaurant_id = ?1 AND id = ?2").bind(restaurant.id, categoryId).first();
  if (!category) throw new HttpError(404, "category_not_found", "Category not found in this restaurant");
  const start = (await env.DB.prepare("SELECT COALESCE(MAX(sort_order) + 1, 0) AS n FROM dishes WHERE restaurant_id = ?1 AND category_id = ?2").bind(restaurant.id, categoryId).first()).n;

  await env.DB.batch([
    ...dishes.map((d, i) => dishInsert(env.DB, restaurant.id, categoryId, d, start + i)),
    snapshotStatement(env.DB, restaurant.id)
  ]);
  return json({ added: dishes.length, category_id: categoryId }, 201);
}

// Bulk upload: replaces the whole menu of ONE restaurant (its categories and dishes) atomically.
async function replaceMenu(request, env, slug) {
  const restaurant = await findRestaurant(env, slug);
  const body = await readJsonObject(request);
  if (!Array.isArray(body.sections) || body.sections.length === 0) throw invalid("sections", "sections must be a non-empty array");
  if (body.sections.length > MAX_CATEGORIES_PER_IMPORT) throw invalid("sections", `at most ${MAX_CATEGORIES_PER_IMPORT} sections`);

  const seen = new Set();
  let dishCount = 0;
  const sections = body.sections.map((raw, i) => {
    const c = categoryInput(raw, i, `sections[${i}]`);
    if (seen.has(c.id)) throw invalid(`sections[${i}].id`, `duplicate section id "${c.id}"`);
    seen.add(c.id);
    if (!Array.isArray(raw.items)) throw invalid(`sections[${i}].items`, "items must be an array");
    const dishes = raw.items.map((d, j) => dishInput(d, `sections[${i}].items[${j}]`));
    dishCount += dishes.length;
    return { ...c, dishes };
  });
  if (dishCount > 1000) throw invalid("sections", "at most 1000 dishes per import");

  const statements = [
    env.DB.prepare("DELETE FROM media WHERE restaurant_id = ?1").bind(restaurant.id),
    // ON DELETE CASCADE removes dishes of this restaurant's categories; other restaurants are untouched (restaurant_id filter).
    env.DB.prepare("DELETE FROM categories WHERE restaurant_id = ?1").bind(restaurant.id)
  ];
  sections.forEach((c, i) => {
    statements.push(categoryInsert(env.DB, restaurant.id, c, i));
    c.dishes.forEach((d, j) => statements.push(dishInsert(env.DB, restaurant.id, c.id, d, j)));
  });
  statements.push(snapshotStatement(env.DB, restaurant.id));
  await env.DB.batch(statements); // one transaction: on any error nothing changes
  // Preserve previously published photo bytes for recovery; D1 records retired keys.
  return json({ restaurant: slug, sections: sections.length, dishes: dishCount, public_menu_url: `/${slug}` });
}


async function setRestaurantCart(request, env, slug) {
  const body = await readJsonObject(request);
  if (typeof body.enabled !== "boolean") throw invalid("enabled", "enabled must be a boolean");
  const restaurant = await env.DB.prepare("SELECT id, slug, plan_key, cart_enabled, analytics_level, offer_version FROM restaurants WHERE slug = ?1 LIMIT 1").bind(slug).first();
  if (!restaurant) throw new HttpError(404, "restaurant_not_found", "Restaurant not found");
  if (rowPlan(restaurant) && rowPlan(restaurant)?.cart_enabled !== body.enabled) {
    throw new HttpError(409,"managed_plan","Change the restaurant plan instead");
  }
  if (body.enabled && SNAPSHOT_LOCKED_SLUGS.has(restaurant.slug)) {
    throw new HttpError(409, "snapshot_locked", "This restaurant has a legacy snapshot that cannot safely be rebuilt for cart support");
  }
  const statements = [env.DB.prepare("UPDATE restaurants SET cart_enabled = ?1 WHERE id = ?2").bind(body.enabled ? 1 : 0, restaurant.id)];
  if (body.enabled) statements.push(snapshotStatement(env.DB, restaurant.id));
  await env.DB.batch(statements);
  return json({ ok: true, restaurant: slug, cart_enabled: body.enabled });
}

async function setRestaurantAnalytics(request, env, slug) {
  const body=await readJsonObject(request);
  if(!["off","basic","advanced"].includes(body.level))throw invalid("level","level must be off, basic or advanced");
  const restaurant=await env.DB.prepare("SELECT id, slug, plan_key, cart_enabled, analytics_level, offer_version FROM restaurants WHERE slug = ?1 LIMIT 1").bind(slug).first();
  if(!restaurant)throw new HttpError(404,"restaurant_not_found","Restaurant not found");
  if(rowPlan(restaurant) && rowPlan(restaurant)?.analytics_level!==body.level)throw new HttpError(409,"managed_plan","Change the restaurant plan instead");
  if(restaurant.slug==="cartel"&&body.level!=="off")throw new HttpError(409,"legacy_analytics_locked","Legacy menu does not support analytics");
  await env.DB.prepare("UPDATE restaurants SET analytics_level = ?1 WHERE id = ?2").bind(body.level,restaurant.id).run();
  return json({ok:true,restaurant:slug,analytics_level:body.level});
}

async function restaurantPlan(request,env,slug){
  const restaurant=await env.DB.prepare("SELECT id, slug, plan_key, cart_enabled, analytics_level, offer_version FROM restaurants WHERE slug = ?1 LIMIT 1").bind(slug).first();
  if(!restaurant)throw new HttpError(404,"restaurant_not_found","Restaurant not found");
  if(request.method==="GET")return json({restaurant:slug,plan_key:rowPlan(restaurant)?.plan_key??null,cart_enabled:restaurant.cart_enabled===1,analytics_level:restaurant.analytics_level,...(restaurant.offer_version===3?{offer_version:3,dish_limit:rowPlan(restaurant)?.dish_limit}:{}),legacy_locked:SNAPSHOT_LOCKED_SLUGS.has(slug)});
  if(request.method!=="PUT")throw new HttpError(405,"method_not_allowed","Use GET or PUT",{headers:{allow:"GET, PUT"}});
  const body=await readJsonObject(request);
  const plan=getPlan(body.plan_key,restaurant.offer_version);
  if(!plan)throw invalid("plan_key","Invalid plan for this restaurant’s offer version");
  if(body.offer_version!==undefined&&body.offer_version!==restaurant.offer_version)throw new HttpError(409,"offer_version_locked","Existing terms must be preserved");
  if(SNAPSHOT_LOCKED_SLUGS.has(restaurant.slug))throw new HttpError(409,"legacy_plan_locked","Legacy restaurant must be migrated before assigning a plan");
  // One atomic UPDATE preserves menu content, IDs, images, URL and analytics history.
  await env.DB.prepare("UPDATE restaurants SET plan_key = ?1, cart_enabled = ?2, analytics_level = ?3, template_key=CASE WHEN offer_version=3 AND ?1 IS NULL THEN 'minimal' ELSE template_key END, updated_at = CURRENT_TIMESTAMP WHERE id = ?4")
    .bind(dbPlanKey(plan),Number(plan.cart_enabled),plan.analytics_level,restaurant.id).run();
  return json({ok:true,restaurant:slug,...plan});
}

// ---------- Router ----------
export async function handleAdmin(request, env, path) {
  try {
    await requireAdmin(request, env);          // auth first: unauthenticated callers cannot probe which routes exist
    if (!env.DB) throw new HttpError(503, "database_unavailable", "Database is not configured");
    const parts = path.split("/").filter(Boolean).slice(2); // after "api","admin"
    const method = request.method;

    if (parts[0] === "onboard") {
      if (parts.length !== 1 || method !== "POST") throw new HttpError(405, "method_not_allowed", "Use POST", { headers: { allow: "POST" } });
      return await onboardRestaurant(request, env);
    }

    if (parts[0] === "restaurants") {
      if (parts.length === 1) {
        if(method==="GET"){
          const data=await listRestaurants(env,new URL(request.url));
          if(env.MARKET==="TR"&&!data.error){
          data.summary.monthly_expected_rub=null;data.summary.received_rub=null;
          for(const row of data.restaurants){row.connection_rub=row.plan_key==="free"?0:null;row.monthly_rub=row.plan_key==="free"?0:null;}
          data.billing_pending=true;
          }
          return json(data,data.error?422:200);
        }
        if (method !== "POST") throw new HttpError(405, "method_not_allowed", "Use POST", { headers: { allow: "POST" } });
        return await createRestaurant(request, env);
      }
      const slug = parts[1];
      if (!SLUG_RE.test(slug)) throw new HttpError(404, "not_found", "Not found");
      if (parts.length === 3 && parts[2] === "owner") {
        if (method !== "POST") throw new HttpError(405, "method_not_allowed", "Use POST", { headers: { allow: "POST" } });
        return await createOwner(request, env, slug);
      }
      if(parts.length===3&&parts[2]==="billing"){
        if(method==="GET"){
          const data=await restaurantBilling(env,slug);
          if(data&&env.MARKET==="TR"){data.connection_rub=data.plan_key==="free"?0:null;data.monthly_rub=data.plan_key==="free"?0:null;data.billing_pending=true;}
          return data?json(data):json({error:"restaurant_not_found"},404);
        }
        if(method==="POST"){
          if(env.MARKET==="TR")return json({error:"turkish_billing_pending",message:"Türkiye paket ücretleri henüz onaylanmadı."},409);
          const result=await recordPayment(env,slug,await readJsonObject(request));
          return result.data?json(result.data):json({error:result.error},result.status);
        }
        return json({error:"method_not_allowed"},405,{allow:"GET, POST"});
      }
      if (parts.length === 3 && parts[2] === "plan") return await restaurantPlan(request,env,slug);
      if (parts.length === 3 && parts[2] === "analytics") {
        if(method!=="PUT")throw new HttpError(405,"method_not_allowed","Use PUT",{headers:{allow:"PUT"}});
        return await setRestaurantAnalytics(request,env,slug);
      }
      if (parts.length === 3 && parts[2] === "cart") {
        if (method !== "PUT") throw new HttpError(405, "method_not_allowed", "Use PUT", { headers: { allow: "PUT" } });
        return await setRestaurantCart(request, env, slug);
      }
      if (parts.length === 3 && parts[2] === "status") {
        if (method !== "PUT") throw new HttpError(405, "method_not_allowed", "Use PUT", { headers: { allow: "PUT" } });
        return await setRestaurantStatus(request, env, slug);
      }
      if (parts.length === 4 && parts[2] === "owner" && parts[3] === "password") {
        if (method !== "POST") throw new HttpError(405, "method_not_allowed", "Use POST", { headers: { allow: "POST" } });
        return await resetOwnerPassword(request, env, slug);
      }
      if (parts.length === 3 && parts[2] === "categories") {
        if (method !== "POST") throw new HttpError(405, "method_not_allowed", "Use POST", { headers: { allow: "POST" } });
        return await createCategory(request, env, slug);
      }
      if (parts.length === 3 && parts[2] === "menu") {
        if (method !== "PUT") throw new HttpError(405, "method_not_allowed", "Use PUT", { headers: { allow: "PUT" } });
        return await replaceMenu(request, env, slug);
      }
      if (parts.length === 5 && parts[2] === "categories" && parts[4] === "dishes") {
        if (method !== "POST") throw new HttpError(405, "method_not_allowed", "Use POST", { headers: { allow: "POST" } });
        if (!CATEGORY_ID_RE.test(parts[3])) throw new HttpError(404, "not_found", "Not found");
        return await addDishes(request, env, slug, parts[3]);
      }
    }
    throw new HttpError(404, "not_found", "Not found");
  } catch (err) {
    if (err instanceof HttpError) {
      const { headers, ...rest } = err.extra;
      return json({ error: err.code, message: err.message, ...rest }, err.status, headers || {});
    }
    const databaseMessage = String(err && err.message || err || "");
    if(/dish_limit_exceeded/.test(databaseMessage))return json({error:"dish_limit_exceeded",message:"Paketin ürün sınırı aşıldı. Değişiklikler kaydedilmedi."},409);
    if(/plan_features_mismatch|offer_version_locked/.test(databaseMessage))return json({error:"managed_plan",message:"Bu işlem mevcut pakette kullanılamaz."},409);
    if (/Network connection lost|Replica disconnected from primary|D1 DB reset because its code was updated|Internal error while starting up D1 DB storage caused object to be reset|Internal error in D1 DB storage caused object to be reset|Cannot resolve D1 DB due to transient issue on remote node|D1 DB is overloaded\. (?:Requests queued for too long|Too many requests queued)|D1 DB is overloaded\. Too many resources consumed within a 10 second window|D1 DB's isolate exceeded its memory limit and was reset|SQLITE_BUSY|SQLITE_LOCKED|database is locked|database is busy|\b7429\b/i.test(databaseMessage)) {
      console.error("admin database temporarily unavailable", err && err.message);
      return json({ error: "database_unavailable", message: "Database temporarily unavailable" }, 503, { "retry-after": "5" });
    }
    if (/\bD1_(?:ERROR|EXEC_ERROR|TYPE_ERROR|COLUMN_NOTFOUND|BINDING_ERROR)\b|SQLITE_[A-Z_]+|database is locked|database is busy/i.test(databaseMessage)) {
      console.error("admin database operation failed", err && err.message);
      return json({ error: "internal_error", message: "Unexpected error" }, 500);
    }
    console.error("admin api error", err && err.message);
    return json({ error: "internal_error", message: "Unexpected error" }, 500);
  }
}