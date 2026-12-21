import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sqliteTestProxy } from "./sqlite-d1-test-adapter.mjs";
import worker from "../src/index.js";
import { hashPassword } from "../src/auth.js";
import { addMonth, billingDay, recordPayment, restaurantBilling, listRestaurants } from "../src/billing.js";

// Integration tests: real D1 (local, in a temp dir) + all checked-in migrations. Nothing remote is touched.
const TOKEN = "test-admin-token-0123456789-abcdefghijklmnop";
let proxy, env, dir;
const mediaStore = new Map();
const fixture={restaurant:{id:"cartel",name:"Test fixture",currency:"₺"},sections:Array.from({length:18},(_,i)=>({id:"fixture-"+i,title:"Kategori "+(i+1),group:i<14?"kitchen":"bar",items:[...Array.from({length:i<2?10:9},(_,j)=>["Ürün "+(i+1)+"-"+(j+1),j===1?"200 / 250":200,null,null,null]),...(i<3?[{sub:"Test"}]:[])]}))};

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "qr-menu-test-"));
  if(process.env.QR_TEST_SQLITE==="1")proxy=sqliteTestProxy();
  else {
    const {getPlatformProxy}=await import("wrangler");
    execFileSync("npx", ["wrangler", "d1", "migrations", "apply", "DB", "--local", "--persist-to", dir], { stdio: "ignore" });
    proxy=await getPlatformProxy({configPath:"wrangler.jsonc",persist:{path:join(dir,"v3")}});
  }
  // Synthetic legacy fixture tests locking behavior; never load Russian customer data.
  const DB=proxy.env.DB;
  await DB.prepare("INSERT INTO restaurants(id,slug,name,template_key,currency,timezone) VALUES('cartel','cartel','Test fixture','cartel','₺','Europe/Istanbul')").run();
  const statements=[];
  for(const section of fixture.sections){
    statements.push(DB.prepare("INSERT INTO categories(id,restaurant_id,title,group_key,sort_order) VALUES(?1,'cartel',?2,?3,?4)").bind(section.id,section.title,section.group,fixture.sections.indexOf(section)));
    for(const [i,item] of section.items.entries())if(Array.isArray(item))statements.push(DB.prepare("INSERT INTO dishes(id,restaurant_id,category_id,name,price,sort_order) VALUES(?1,'cartel',?2,?3,?4,?5)").bind(section.id+"-"+i,section.id,item[0],item[1],i));
  }
  statements.push(DB.prepare("INSERT INTO menu_snapshots(restaurant_id,version,menu_json) VALUES('cartel',1,?1)").bind(JSON.stringify(fixture)));
  await DB.batch(statements);
  env = { ...proxy.env, MARKET: undefined, ASSETS: { fetch: async (request) => ["/menu.html", "/menu"].includes(new URL(request.url).pathname) ? new Response("<!doctype html><html><head></head><body>menu-template</body></html>", { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }) : ["/login", "/dashboard", "/platform-admin"].includes(new URL(request.url).pathname) ? new Response("static-page", { status: 200 }) : new Response("x", { status: 404 }) }, ADMIN_TOKEN: TOKEN, MEDIA: {
    put: async (key, value, options) => mediaStore.set(key, { bytes: new Uint8Array(value), mime: options.httpMetadata.contentType }),
    get: async (key) => { const item = mediaStore.get(key); return item ? { body: new Response(item.bytes).body, httpEtag: '"mock"', httpMetadata: { contentType: item.mime } } : null; },
    delete: async (key) => mediaStore.delete(key)
  }, ADMIN_AUTH_RATE_LIMITER: { limit: async () => ({ success: true }) }, ANALYTICS_VIEW_LIMITER: {limit:async()=>({success:true})}, ANALYTICS_ACTION_LIMITER:{limit:async()=>({success:true})} };
});
after(async () => {
  await proxy?.dispose();
  rmSync(dir, { recursive: true, force: true });
});

const call = (method, path, body, { token = TOKEN, e = env, headers = {} } = {}) =>
  worker.fetch(new Request(`https://example.test${path}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...headers
    },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body)
  }), e);

const publicMenu = async (slug) => {
  const r = await worker.fetch(new Request(`https://example.test/api/public/${slug}/menu`), env);
  return { status: r.status, body: r.status === 200 ? await r.json() : null };
};

test("auth: no token / wrong token → 401, unconfigured → 503", async () => {
  assert.equal((await call("POST", "/api/admin/restaurants", {}, { token: null })).status, 401);
  assert.equal((await call("POST", "/api/admin/restaurants", {}, { token: "x".repeat(40) })).status, 401);
  const r = await call("POST", "/api/admin/restaurants", {}, { token: null });
  assert.equal(r.headers.get("www-authenticate"), 'Bearer realm="admin"');
  const noSecret = { ...env, ADMIN_TOKEN: undefined };
  assert.equal((await call("POST", "/api/admin/restaurants", {}, { e: noSecret })).status, 503);
  const weak = { ...env, ADMIN_TOKEN: "short" };
  assert.equal((await call("POST", "/api/admin/restaurants", {}, { token: "short", e: weak })).status, 503);
  // unknown admin path is also protected (no route probing)
  assert.equal((await call("GET", "/api/admin/whatever", undefined, { token: null })).status, 401);
});

test("create restaurant: validation, slug uniqueness, reserved slugs", async () => {
  const bad = await call("POST", "/api/admin/restaurants", { slug: "Bad Slug!", name: "X" });
  assert.equal(bad.status, 422);
  assert.equal((await bad.json()).field, "slug");
  assert.equal((await call("POST", "/api/admin/restaurants", { slug: "a", name: "X" })).status, 422);
  assert.equal((await call("POST", "/api/admin/restaurants", { slug: "-ab", name: "X" })).status, 422);
  assert.equal((await call("POST", "/api/admin/restaurants", { slug: "api", name: "X" })).status, 409);
  assert.equal((await call("POST", "/api/admin/restaurants", { slug: "luna", name: "" })).status, 422);
  assert.equal((await call("POST", "/api/admin/restaurants", { slug: "luna", name: "L", timezone: "Mars/Base" })).status, 422);
  assert.equal((await call("POST", "/api/admin/restaurants", "{broken")).status, 400);
  const wrongType = await call("POST", "/api/admin/restaurants", "slug=luna", { headers: { "content-type": "text/plain" } });
  assert.equal(wrongType.status, 415);

  const ok = await call("POST", "/api/admin/restaurants", { slug: "luna", name: "Luna" });
  assert.equal(ok.status, 201);
  const created = await ok.json();
  assert.equal(created.restaurant.slug, "luna");
  assert.equal(created.public_menu_url, "/luna");
  // exact duplicate, and case-insensitive duplicate (slug column is COLLATE NOCASE; uppercase is also rejected by validation)
  assert.equal((await call("POST", "/api/admin/restaurants", { slug: "luna", name: "Again" })).status, 409);
  assert.equal((await call("POST", "/api/admin/restaurants", { slug: "cartel", name: "Fake Cartel" })).status, 409);
});

test("system page slugs cannot be provisioned as permanent restaurant QR URLs", async () => {
  for (const slug of ["dashboard", "platform-admin", "platform-info", "menu", "index", "price-list"]) {
    const created = await call("POST", "/api/admin/restaurants", { slug, name: "Reserved" });
    assert.equal(created.status, 409, slug);
    assert.equal((await created.json()).error, "slug_reserved");
    const onboarded = await call("POST", "/api/admin/onboard", {
      slug, name: "Reserved", email: "reserved-slug@example.com", password: "temporary-pass-123"
    });
    assert.equal(onboarded.status, 409, slug);
    assert.equal((await onboarded.json()).error, "slug_reserved");
    assert.equal(await env.DB.prepare("SELECT id FROM restaurants WHERE slug = ?1").bind(slug).first(), null);
  }
});

test("atomic onboarding creates restaurant and owner together", async () => {
  const response = await call("POST", "/api/admin/onboard", {
    slug: "onboard-cafe", name: "Onboard Cafe", email: "new-owner@example.com",
    password: "temporary-pass-123", currency: "₺", timezone: "Europe/Istanbul"
  });
  assert.equal(response.status, 201);
  const data = await response.json();
  assert.equal(data.restaurant.slug, "onboard-cafe");
  assert.equal(data.owner.email, "new-owner@example.com");
  assert.equal(data.owner.account_existing, false);
  const cartelResponse = await call("POST", "/api/admin/onboard", {
    slug: "cartel-template", name: "Cartel Template", email: "cartel-owner@example.com",
    password: "temporary-pass-123", template_key: "cartel"
  });
  assert.equal(cartelResponse.status, 201);
  const cartelData = await cartelResponse.json();
  assert.equal(cartelData.restaurant.template_key, "cartel");
  assert.equal((await publicMenu("cartel-template")).body.restaurant.template_key, "cartel");
  const user = await env.DB.prepare("SELECT id FROM users WHERE email = ?1").bind("new-owner@example.com").first();
  assert.ok(user);
  const membership = await env.DB.prepare("SELECT role FROM restaurant_users WHERE restaurant_id = ?1 AND user_id = ?2").bind(data.restaurant.id, user.id).first();
  assert.equal(membership.role, "owner");
  const invalid = await call("POST", "/api/admin/onboard", {
    slug: "invalid-cafe", name: "Invalid", email: "not-an-email", password: "temporary-pass-123"
  });
  assert.equal(invalid.status, 422);
  const partial = await env.DB.prepare("SELECT id FROM restaurants WHERE slug = 'invalid-cafe'").first();
  assert.equal(partial, null);
});

test("platform admin onboarding page is served", async () => {
  const page = await worker.fetch(new Request("https://example.test/platform-admin"), env);
  assert.equal(page.status, 200);
  assert.equal(await page.text(), "static-page");
});

test("active restaurant slug serves the shared public menu page; unknown slug stays 404", async () => {
  const page = await worker.fetch(new Request("https://example.test/luna"), env);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.ok(html.includes('window.__QR_MENU_SLUG__="luna"'), "public menu page receives its restaurant slug");
  assert.match(html, /menu-template/);
  const missing = await worker.fetch(new Request("https://example.test/not-a-restaurant"), env);
  assert.equal(missing.status, 404);
});

test("new restaurant is immediately available in the public API with an empty menu", async () => {
  const { status, body } = await publicMenu("luna");
  assert.equal(status, 200);
  assert.deepEqual(body, { restaurant: { id: "luna", name: "Luna", currency: "₺", template_key: "minimal", cart_enabled: false, analytics_level: "off" }, sections: [] });
});

test("public menu rebuilds a missing snapshot for an existing active restaurant", async () => {
  await env.DB.prepare("DELETE FROM menu_snapshots WHERE restaurant_id = (SELECT id FROM restaurants WHERE slug = 'luna')").run();
  const rebuilt = await publicMenu("luna");
  assert.equal(rebuilt.status, 200);
  assert.deepEqual(rebuilt.body, { restaurant: { id: "luna", name: "Luna", currency: "₺", template_key: "minimal", cart_enabled: false, analytics_level: "off" }, sections: [] });
  const snapshot = await env.DB.prepare("SELECT count(*) AS count FROM menu_snapshots WHERE restaurant_id = (SELECT id FROM restaurants WHERE slug = 'luna')").first();
  assert.equal(snapshot.count, 1);
});

test("add category and dishes → public menu reflects them", async () => {
  assert.equal((await call("POST", "/api/admin/restaurants/luna/categories", { id: "pizza", title: "Пицца" })).status, 201);
  assert.equal((await call("POST", "/api/admin/restaurants/luna/categories", { id: "pizza", title: "Dup" })).status, 409);
  assert.equal((await call("POST", "/api/admin/restaurants/luna/categories", { id: "bar-x", title: "T", group: "nope" })).status, 422);
  assert.equal((await call("POST", "/api/admin/restaurants/luna/categories", { id: "drinks", title: "Напитки", group: "bar" })).status, 201);

  const added = await call("POST", "/api/admin/restaurants/luna/categories/pizza/dishes", {
    dishes: [
      { name: "Маргарита", price: 550, weight: "400 г", description: "Томаты, моцарелла" },
      { name: "Пепперони", price: "620", tag: "острое" },
      ["Дня", "от 500", "", "по запросу"],
      { name: "Без цены" }
    ]
  });
  assert.equal(added.status, 201);
  assert.equal((await added.json()).added, 4);

  const { body } = await publicMenu("luna");
  assert.deepEqual(body.sections.map((s) => [s.id, s.group]), [["pizza", "kitchen"], ["drinks", "bar"]]);
  assert.deepEqual(body.sections[0].items.map((item) => item.slice(0, 5)), [
    ["Маргарита", 550, "400 г", "Томаты, моцарелла", null],
    ["Пепперони", 620, null, null, "острое"],
    ["Дня", "от 500", null, "по запросу", null],
    ["Без цены", null, null, null, null]
  ]);
  assert.ok(body.sections[0].items.every((item) => typeof item[6] === "string" && item[6].startsWith("d_") && Number.isInteger(item[7])));
  assert.deepEqual(body.sections[1].items, []);
});



test("legacy unassigned restaurant can still use individual cart flags", async () => {
  await env.DB.prepare("UPDATE restaurants SET plan_key = NULL WHERE slug = 'luna'").run();
  const enabled = await call("PUT", "/api/admin/restaurants/luna/cart", { enabled: true });
  assert.equal(enabled.status, 200);
  assert.deepEqual(await enabled.json(), { ok: true, restaurant: "luna", cart_enabled: true });
  assert.equal((await publicMenu("luna")).body.restaurant.cart_enabled, true);

  const disabled = await call("PUT", "/api/admin/restaurants/luna/cart", { enabled: false });
  assert.equal(disabled.status, 200);
  assert.equal((await publicMenu("luna")).body.restaurant.cart_enabled, false);

  assert.equal((await call("PUT", "/api/admin/restaurants/luna/cart", { enabled: "true" })).status, 422);
  assert.equal((await call("PUT", "/api/admin/restaurants/missing-cart/cart", { enabled: true })).status, 404);
});

test("dish validation and unknown category", async () => {
  const p = "/api/admin/restaurants/luna/categories";
  assert.equal((await call("POST", `${p}/missing/dishes`, { dishes: [{ name: "x" }] })).status, 404);
  assert.equal((await call("POST", `${p}/pizza/dishes`, { dishes: [] })).status, 422);
  assert.equal((await call("POST", `${p}/pizza/dishes`, { dishes: [{ name: "" }] })).status, 422);
  assert.equal((await call("POST", `${p}/pizza/dishes`, { dishes: [{ name: "x", price: -5 }] })).status, 422);
  assert.equal((await call("POST", `${p}/pizza/dishes`, { dishes: [{ name: "x", price: 1.5 }] })).status, 422);
  assert.equal((await call("POST", `${p}/pizza/dishes`, { dishes: [{ name: "x".repeat(121) }] })).status, 422);
  assert.equal((await call("POST", `${p}/pizza/dishes`, { dishes: [{ sub: "Фреши" }] })).status, 422);
  // a bad dish anywhere in the request means nothing is inserted
  const before = (await publicMenu("luna")).body.sections[0].items.length;
  await call("POST", `${p}/pizza/dishes`, { dishes: [{ name: "ok" }, { name: "" }] });
  assert.equal((await publicMenu("luna")).body.sections[0].items.length, before);
  assert.equal((await call("POST", "/api/admin/restaurants/nope/categories/pizza/dishes", { dishes: [{ name: "x" }] })).status, 404);
});

test("bulk upload (cartel.json format) replaces only this restaurant's menu", async () => {
  await call("POST", "/api/admin/restaurants", { slug: "bistro", name: "Bistro" });
  await call("PUT", "/api/admin/restaurants/bistro/menu", {
    sections: [{ id: "pizza", title: "Пицца", group: "kitchen", items: [["Сырная", 400]] }]
  });
  const lunaBefore = JSON.stringify((await publicMenu("luna")).body);

  const cartel = fixture;
  const sections = cartel.sections.map((s) => ({ id: s.id, title: s.title, group: s.group, items: s.items.filter(Array.isArray) }));
  const dishTotal = sections.reduce((n, s) => n + s.items.length, 0);
  const r = await call("PUT", "/api/admin/restaurants/luna/menu", { sections });
  assert.equal(r.status, 200);
  assert.deepEqual([(await r.json()).sections, dishTotal], [18, 164]);

  const luna = (await publicMenu("luna")).body;
  assert.equal(luna.sections.length, 18);
  assert.equal(luna.sections.flatMap((s) => s.items).length, 164);
  assert.notEqual(JSON.stringify(luna), lunaBefore);
  assert.equal(luna.sections[0].items[0][0], "Ürün 1-1");
  assert.ok(luna.sections.flatMap((s) => s.items).some((i) => i[1] === "200 / 250"), "text prices kept as text");

  // the other restaurant is untouched, the same category id exists in both tenants
  const bistro = (await publicMenu("bistro")).body;
  assert.deepEqual(bistro.sections[0].items.map((item) => item.slice(0, 5)), [["Сырная", 400, null, null, null]]);
  // the snapshot is a copy, so also check the tables themselves
  const rows = await env.DB.prepare(
    "SELECT (SELECT count(*) FROM categories c JOIN restaurants r ON r.id = c.restaurant_id WHERE r.slug = 'bistro') AS cats," +
    " (SELECT count(*) FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE r.slug = 'bistro') AS dishes," +
    " (SELECT count(*) FROM dishes d WHERE d.restaurant_id = 'cartel') AS cartel_dishes").first();
  assert.deepEqual({ ...rows }, { cats: 1, dishes: 1, cartel_dishes: 164 });
});

test("bulk upload is atomic and validated: a bad item changes nothing", async () => {
  const before = JSON.stringify((await publicMenu("bistro")).body);
  const bad = await call("PUT", "/api/admin/restaurants/bistro/menu", {
    sections: [
      { id: "new-one", title: "N", items: [["ok", 1]] },
      { id: "second", title: "S", items: [["fine", 2], { sub: "Фреши" }] }
    ]
  });
  assert.equal(bad.status, 422);
  assert.equal(JSON.stringify((await publicMenu("bistro")).body), before);
  assert.equal((await call("PUT", "/api/admin/restaurants/bistro/menu", { sections: [{ id: "a-b", title: "x", items: [] }, { id: "a-b", title: "y", items: [] }] })).status, 422);
  assert.equal((await call("PUT", "/api/admin/restaurants/bistro/menu", { sections: [] })).status, 422);
});

test("Cartel is protected: API writes are refused and its snapshot is unchanged", async () => {
  const before = JSON.stringify((await publicMenu("cartel")).body);
  assert.equal((await call("PUT", "/api/admin/restaurants/cartel/menu", { sections: [{ id: "x1", title: "X", items: [] }] })).status, 409);
  assert.equal((await call("POST", "/api/admin/restaurants/cartel/categories", { id: "extra", title: "E" })).status, 409);
  assert.equal(JSON.stringify((await publicMenu("cartel")).body), before);
  const m = (await publicMenu("cartel")).body;
  assert.equal(m.sections.flatMap((s) => s.items).filter((i) => !Array.isArray(i)).length, 3, "subheadings still present");
});

test("deactivated restaurant is hidden from public, owner and media routes while its data is preserved", async () => {
  const provision = await call("POST", "/api/admin/restaurants/bistro/owner", {
    email: "bistro-owner@example.com", password: "bistro-owner-password-42"
  });
  assert.equal(provision.status, 201);
  const login = await worker.fetch(new Request("https://example.test/api/auth/login", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "bistro-owner@example.com", password: "bistro-owner-password-42" })
  }), env);
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie").split(";")[0];

  const ownerMenu = await worker.fetch(new Request("https://example.test/api/owner/bistro", { headers: { cookie } }), env);
  assert.equal(ownerMenu.status, 200);
  const dishId = (await ownerMenu.json()).menu.sections[0].items[0][6];
  const form = new FormData();
  form.append("dish_id", dishId);
  form.append("file", new Blob([Uint8Array.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0,0,13,0x49,0x48,0x44,0x52,0,0,0,1,0,0,0,1,8,6,0,0,0])], { type: "image/png" }), "dish.png");
  const uploaded = await worker.fetch(new Request("https://example.test/api/owner/bistro/media", {
    method: "POST", headers: { cookie }, body: form
  }), env);
  assert.equal(uploaded.status, 201);
  const imageUrl = (await uploaded.json()).image_url;
  assert.equal(mediaStore.size, 1);

  const brokenDatabase = { ...env, DB: { prepare() { throw new Error("simulated D1 outage"); } } };
  const menuUnavailable = await worker.fetch(new Request("https://example.test/api/public/bistro/menu"), brokenDatabase);
  assert.equal(menuUnavailable.status, 503);
  assert.equal((await menuUnavailable.json()).error, "database_unavailable");
  assert.equal(menuUnavailable.headers.get("retry-after"), "5");

  const brokenMedia = { ...env, MEDIA: { ...env.MEDIA, get: async () => { throw new Error("simulated R2 outage"); } } };
  const photoUnavailable = await worker.fetch(new Request("https://example.test" + imageUrl), brokenMedia);
  assert.equal(photoUnavailable.status, 503);
  assert.equal((await photoUnavailable.json()).error, "media_storage_unavailable");
  assert.equal(photoUnavailable.headers.get("retry-after"), "5");

  assert.equal((await call("PUT", "/api/admin/restaurants/bistro/status", { is_active: "false" })).status, 422,
    "status changes require an explicit boolean");
  assert.equal((await call("PUT", "/api/admin/restaurants/bistro/status", { is_active: false }, { token: null })).status, 401,
    "status changes require platform admin authentication");
  const deactivated = await call("PUT", "/api/admin/restaurants/bistro/status", { is_active: false });
  assert.equal(deactivated.status, 200);
  assert.deepEqual(await deactivated.json(), { ok: true, restaurant: "bistro", is_active: false });
  assert.equal((await publicMenu("bistro")).status, 404);
  assert.equal((await call("PUT", "/api/admin/restaurants/bistro/menu", { sections: [{ id: "a-b", title: "x", items: [] }] })).status, 404);
  assert.equal((await worker.fetch(new Request("https://example.test/api/owner/bistro", { headers: { cookie } }), env)).status, 404,
    "an existing owner session cannot access an inactive restaurant");
  const ownerList = await worker.fetch(new Request("https://example.test/api/owner", { headers: { cookie } }), env);
  assert.deepEqual((await ownerList.json()).restaurants, [], "inactive restaurant is removed from the owner's active restaurant list");
  assert.equal((await worker.fetch(new Request("https://example.test" + imageUrl), env)).status, 404,
    "media URL is inaccessible while the restaurant is inactive");
  assert.equal(mediaStore.size, 1, "deactivation preserves the R2 object instead of irreversibly deleting the photo");

  const reactivated = await call("PUT", "/api/admin/restaurants/bistro/status", { is_active: true });
  assert.equal(reactivated.status, 200);
  assert.equal((await publicMenu("bistro")).status, 200, "reactivation republishes the preserved menu");
  assert.equal((await worker.fetch(new Request("https://example.test" + imageUrl), env)).status, 200,
    "reactivation restores access to the preserved photo");
  assert.equal((await worker.fetch(new Request("https://example.test/api/owner/bistro", { headers: { cookie } }), env)).status, 200,
    "the owner's still-valid session works again after reactivation");
  assert.equal(mediaStore.size, 1, "reactivation does not duplicate or delete media");

  const cleanup = await worker.fetch(new Request("https://example.test/api/owner/bistro/media/" + imageUrl.split("/").pop(), {
    method: "DELETE", headers: { cookie }
  }), env);
  assert.equal(cleanup.status, 200, "test removes its own uploaded media through the owner API");
  assert.equal(mediaStore.size, 1, "retired photo bytes remain recoverable");
  assert.equal((await worker.fetch(new Request("https://example.test"+imageUrl),env)).status,404);
  const retired=await env.DB.prepare("SELECT r2_key,byte_size FROM retired_media WHERE restaurant_id=(SELECT id FROM restaurants WHERE slug='bistro')").first();
  assert.ok(retired&&mediaStore.has(retired.r2_key));
  mediaStore.delete(retired.r2_key); // isolated test mock cleanup only
});

test("method and path handling in the admin API", async () => {
  assert.equal((await call("GET", "/api/admin/restaurants")).status, 200);
  assert.equal((await call("DELETE", "/api/admin/restaurants")).status, 405);
  assert.equal((await call("DELETE", "/api/admin/restaurants/luna/menu")).status, 405);
  assert.equal((await call("POST", "/api/admin/unknown", {})).status, 404);
  assert.equal((await call("POST", "/api/admin/restaurants/BAD_SLUG/categories", {})).status, 404);
});

test("owner account: provision, login, tenant-scoped menu editing and logout", async () => {
  const created = await call("POST", "/api/admin/restaurants", { slug: "ownerplace", name: "Owner Place" });
  assert.equal(created.status, 201);
  const provision = await call("POST", "/api/admin/restaurants/ownerplace/owner", {
    email: "owner@example.com", password: "correct-horse-battery-42"
  });
  assert.equal(provision.status, 201);
  const passwordRecord = await env.DB.prepare("SELECT password_iterations FROM users WHERE email = ?1").bind("owner@example.com").first();
  assert.ok(passwordRecord.password_iterations <= 100000, "password hashing stays within the Cloudflare Workers PBKDF2 limit");

  const login = await worker.fetch(new Request("https://example.test/api/auth/login", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "OWNER@example.com", password: "correct-horse-battery-42" })
  }), env);
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie").split(";")[0];
  assert.match(cookie, /^qr_session=/);

  const dashboard = await worker.fetch(new Request("https://example.test/dashboard"), env);
  assert.equal(dashboard.status, 200);
  const owned = await worker.fetch(new Request("https://example.test/api/owner", { headers: { cookie } }), env);
  assert.equal(owned.status, 200);
  assert.equal((await owned.json()).restaurants[0].slug, "ownerplace");

  const csrfAttempt = await worker.fetch(new Request("https://example.test/api/owner/ownerplace/menu", {
    method: "PUT", headers: { cookie, "content-type": "application/json", origin: "https://attacker.workers.dev" },
    body: JSON.stringify({ sections: [{ id: "pwned", title: "Неавторизованное изменение", items: [] }] })
  }), env);
  assert.equal(csrfAttempt.status, 403, "cross-origin cookie-authenticated writes are rejected");

  const save = await worker.fetch(new Request("https://example.test/api/owner/ownerplace/menu", {
    method: "PUT", headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ sections: [{ id: "mains", title: "Основное", group: "kitchen", items: [["Суп", 250, "300 мл", "Домашний", null]] }] })
  }), env);
  assert.equal(save.status, 200);
  const ownerMenu = await worker.fetch(new Request("https://example.test/api/owner/ownerplace", { headers: { cookie } }), env);
  const savedMenu = (await ownerMenu.json()).menu;
  const dishId = savedMenu.sections[0].items[0][6];
  assert.ok(dishId, "owner API returns stable dish ids");
  const hide = await worker.fetch(new Request("https://example.test/api/owner/ownerplace/menu", {
    method: "PUT", headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ sections: [{ id: "mains", title: "Основное", group: "kitchen", visible: false, items: [["Суп дня", 270, "300 мл", "Обновлённый", null, null, dishId, false]] }] })
  }), env);
  assert.equal(hide.status, 200);
  const ownerMenuAfter = await worker.fetch(new Request("https://example.test/api/owner/ownerplace", { headers: { cookie } }), env);
  const editable = (await ownerMenuAfter.json()).menu.sections[0];
  assert.equal(editable.items[0][6], dishId, "editing a dish preserves its id");
  assert.equal(editable.visible, false, "hidden categories remain editable");
  assert.equal(editable.items[0][7], false, "unavailable dishes remain editable");
  assert.deepEqual((await publicMenu("ownerplace")).body.sections, [], "hidden categories are omitted from public menu");
  const showCategoryHideDish = await worker.fetch(new Request("https://example.test/api/owner/ownerplace/menu", {
    method: "PUT", headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ sections: [{ id: "mains", title: "Основное", group: "kitchen", visible: true, items: [["Суп дня", 270, "300 мл", "Обновлённый", null, null, dishId, false]] }] })
  }), env);
  assert.equal(showCategoryHideDish.status, 200);
  const hiddenDishPublic = await publicMenu("ownerplace");
  assert.equal(hiddenDishPublic.body.sections.length, 1, "published category remains visible");
  assert.deepEqual(hiddenDishPublic.body.sections[0].items, [], "unavailable dish is omitted from public menu");

  const restore = await worker.fetch(new Request("https://example.test/api/owner/ownerplace/menu", {
    method: "PUT", headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ sections: [{ id: "mains", title: "Основное", group: "kitchen", visible: true, items: [["Суп дня", 270, "300 мл", "Обновлённый", null, null, dishId, true]] }] })
  }), env);
  assert.equal(restore.status, 200);
  const publicResult = await publicMenu("ownerplace");
  assert.deepEqual(publicResult.body.sections[0].items[0].slice(0, 5), ["Суп дня", 270, "300 мл", "Обновлённый", null]);
  assert.equal(publicResult.body.sections[0].title, "Основное");
  assert.equal(publicResult.body.sections[0].group, "kitchen");

  // If an old/empty snapshot survives despite visible source categories,
  // the public endpoint repairs it from the tenant's current D1 records.
  await env.DB.prepare(
    "UPDATE menu_snapshots SET menu_json = ?1 WHERE restaurant_id = 'ownerplace'"
  ).bind(JSON.stringify({ restaurant: { id: "ownerplace", name: "Owner Place", currency: "₺" }, sections: [] })).run();
  const repairedPublic = await publicMenu("ownerplace");
  assert.equal(repairedPublic.body.sections[0].items[0][0], "Суп дня");

  const form = new FormData();
  form.append("dish_id", dishId);
  form.append("alt_text", "Суп дня");
  form.append("file", new Blob([Uint8Array.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0,0,13,0x49,0x48,0x44,0x52,0,0,0,1,0,0,0,1,8,6,0,0,0])], { type: "image/png" }), "soup.png");
  const uploaded = await worker.fetch(new Request("https://example.test/api/owner/ownerplace/media", {
    method: "POST", headers: { cookie }, body: form
  }), env);
  assert.equal(uploaded.status, 201);
  let imageUrl = (await publicMenu("ownerplace")).body.sections[0].items[0][5];
  assert.ok(imageUrl.startsWith("/media/ownerplace/"));
  const imageResponse = await worker.fetch(new Request("https://example.test" + imageUrl), env);
  assert.equal(imageResponse.status, 200);
  assert.equal(imageResponse.headers.get("content-type"), "image/png");
  const mediaId = imageUrl.split("/").pop();
  const headImage = await worker.fetch(new Request("https://example.test" + imageUrl, { method: "HEAD" }), env);
  assert.equal(headImage.status, 200, "public image supports HEAD requests");
  assert.equal(headImage.headers.get("content-type"), "image/png");
  assert.equal((await worker.fetch(new Request("https://example.test/api/owner/ownerplace/media/" + mediaId, { method: "DELETE" } ), env)).status, 401, "media deletion requires an authenticated owner");
  assert.equal((await worker.fetch(new Request("https://example.test/media/luna/" + mediaId), env)).status, 404, "media cannot be fetched through another tenant slug");
  assert.equal((await worker.fetch(new Request("https://example.test/api/owner/luna/media/" + mediaId, { method: "DELETE", headers: { cookie } }), env)).status, 404, "owner cannot delete media through another tenant route");

  const invalidImageForm = new FormData();
  invalidImageForm.append("dish_id", dishId);
  invalidImageForm.append("file", new Blob(["not an image"], { type: "image/png" }), "fake.png");
  const invalidImage = await worker.fetch(new Request("https://example.test/api/owner/ownerplace/media", {
    method: "POST", headers: { cookie }, body: invalidImageForm
  }), env);
  assert.equal(invalidImage.status, 415, "upload validates actual image bytes, not just the filename or MIME header");
  assert.equal(mediaStore.size, 1, "rejected upload leaves the existing photo intact");

  const oversizedImageForm = new FormData();
  oversizedImageForm.append("dish_id", dishId);
  oversizedImageForm.append("file", new Blob([Uint8Array.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0,0,13,0x49,0x48,0x44,0x52,0,0,0x80,0,0,0x80,0,8,6,0,0,0])], { type: "image/png" }), "huge.png");
  const oversizedImage = await worker.fetch(new Request("https://example.test/api/owner/ownerplace/media", {
    method: "POST", headers: { cookie }, body: oversizedImageForm
  }), env);
  assert.equal(oversizedImage.status, 422, "images with excessive declared dimensions are rejected");
  assert.equal(mediaStore.size, 1, "oversized image rejection preserves the currently published photo");

  // If D1 rejects the metadata write after R2 accepted the object, the new
  // object must be rolled back and the currently published photo preserved.
  await env.DB.prepare(`
    CREATE TRIGGER fail_owner_media_insert
    BEFORE INSERT ON media
    WHEN NEW.restaurant_id = (SELECT id FROM restaurants WHERE slug = 'ownerplace')
    BEGIN SELECT RAISE(ABORT, 'forced media metadata failure'); END
  `).run();
  let uploadFailure;
  try {
    uploadFailure = await worker.fetch(new Request("https://example.test/api/owner/ownerplace/media", {
      method: "POST", headers: { cookie }, body: form
    }), env);
  } finally {
    await env.DB.prepare("DROP TRIGGER fail_owner_media_insert").run();
  }
  assert.equal(uploadFailure.status, 500, "D1 constraint failures are not mislabeled as transient outages");
  assert.equal((await uploadFailure.json()).error, "internal_error");
  assert.equal(mediaStore.size, 1, "failed metadata write removes the unreferenced R2 object");
  assert.equal((await publicMenu("ownerplace")).body.sections[0].items[0][5], imageUrl,
    "failed replacement keeps the previous photo published");

  const removePhoto = await worker.fetch(new Request("https://example.test/api/owner/ownerplace/media/" + mediaId, { method: "DELETE", headers: { cookie } }), env);
  assert.equal(removePhoto.status, 200);
  assert.equal(mediaStore.size, 1, "unpublished photo bytes are retained");
  assert.equal((await worker.fetch(new Request("https://example.test"+imageUrl),env)).status,404);
  const oldKeys=[...mediaStore.keys()];
  assert.ok(await env.DB.prepare("SELECT r2_key FROM retired_media WHERE r2_key=?1").bind(oldKeys[0]).first());
  const reupload = await worker.fetch(new Request("https://example.test/api/owner/ownerplace/media", { method: "POST", headers: { cookie }, body: form }), env);
  assert.equal(reupload.status, 201);
  imageUrl = (await publicMenu("ownerplace")).body.sections[0].items[0][5];
  const removeDish = await worker.fetch(new Request("https://example.test/api/owner/ownerplace/menu", {
    method: "PUT", headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ sections: [{ id: "mains", title: "Основное", group: "kitchen", items: [] }] })
  }), env);
  assert.equal(removeDish.status, 200);
  assert.equal((await worker.fetch(new Request("https://example.test" + imageUrl), env)).status, 404);
  assert.equal(mediaStore.size, 2, "deleting a dish retires rather than destroys photo bytes");
  for(const key of mediaStore.keys()){
    assert.ok(await env.DB.prepare("SELECT r2_key FROM retired_media WHERE r2_key=?1").bind(key).first());
  }
  mediaStore.clear(); // isolated test mock cleanup only

  const denied = await worker.fetch(new Request("https://example.test/api/owner/luna", { headers: { cookie } }), env);
  assert.equal(denied.status, 404, "owner cannot read another tenant");
  const logout = await worker.fetch(new Request("https://example.test/api/auth/logout", { method: "POST", headers: { cookie } }), env);
  assert.equal(logout.status, 200);
  const after = await worker.fetch(new Request("https://example.test/api/owner", { headers: { cookie } }), env);
  assert.equal(after.status, 401);
});


test("editor role can manage its restaurant but cannot access another tenant", async () => {
  const created = await call("POST", "/api/admin/restaurants", { slug: "editorplace", name: "Editor Place" });
  assert.equal(created.status, 201);
  const restaurant = (await created.json()).restaurant;
  const password = "editor-test-password-42";
  const credentials = await hashPassword(password);
  await env.DB.prepare(
    "INSERT INTO users (id, email, password_hash, password_salt, password_iterations) VALUES (?1, ?2, ?3, ?4, ?5)"
  ).bind("editor-user-1", "editor@example.com", credentials.password_hash, credentials.password_salt, credentials.password_iterations).run();
  await env.DB.prepare(
    "INSERT INTO restaurant_users (restaurant_id, user_id, role) VALUES (?1, ?2, 'editor')"
  ).bind(restaurant.id, "editor-user-1").run();

  const login = await worker.fetch(new Request("https://example.test/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "editor@example.com", password })
  }), env);
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie").split(";")[0];

  const ownMenu = await worker.fetch(new Request("https://example.test/api/owner/editorplace", { headers: { cookie } }), env);
  assert.equal(ownMenu.status, 200, "editor can read the assigned restaurant");
  const save = await worker.fetch(new Request("https://example.test/api/owner/editorplace/menu", {
    method: "PUT",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ sections: [{ id: "mains", title: "Основное", items: [["Суп", 250]] }] })
  }), env);
  assert.equal(save.status, 200, "editor can update the assigned restaurant menu");
  assert.equal((await publicMenu("editorplace")).body.sections[0].items[0][0], "Суп");

  const otherTenant = await worker.fetch(new Request("https://example.test/api/owner/luna", { headers: { cookie } }), env);
  assert.equal(otherTenant.status, 404, "editor cannot read a restaurant without membership");
  const otherTenantWrite = await worker.fetch(new Request("https://example.test/api/owner/luna/menu", {
    method: "PUT",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ sections: [{ id: "intrusion", title: "Nope", items: [] }] })
  }), env);
  assert.equal(otherTenantWrite.status, 404, "editor cannot write to another tenant");
});


test("sessions: expired sessions and deactivated users lose access immediately", async () => {
  const onboard = await call("POST", "/api/admin/onboard", {
    slug: "session-check", name: "Session Check", email: "session-check@example.com",
    password: "session-check-password-42", currency: "₺", timezone: "Europe/Istanbul"
  });
  assert.equal(onboard.status, 201);

  const login = () => worker.fetch(new Request("https://example.test/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "SESSION-CHECK@example.com", password: "session-check-password-42" })
  }), env);

  const firstLogin = await login();
  assert.equal(firstLogin.status, 200);
  const firstCookie = firstLogin.headers.get("set-cookie").split(";")[0];
  const firstToken = decodeURIComponent(firstCookie.slice("qr_session=".length));
  const firstHash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(firstToken)))]
    .map((b) => b.toString(16).padStart(2, "0")).join("");
  // Expiry earlier on the same UTC day previously compared incorrectly to SQLite's space-separated timestamp.
  await env.DB.prepare("UPDATE sessions SET expires_at = strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 second') WHERE token_hash = ?1").bind(firstHash).run();
  const expiredMe = await worker.fetch(new Request("https://example.test/api/auth/me", { headers: { cookie: firstCookie } }), env);
  assert.equal(expiredMe.status, 401, "expired session cannot authenticate");
  const expiredOwner = await worker.fetch(new Request("https://example.test/api/owner", { headers: { cookie: firstCookie } }), env);
  assert.equal(expiredOwner.status, 401, "expired session cannot access owner APIs");

  const secondLogin = await login();
  assert.equal(secondLogin.status, 200, "user can establish a fresh session");
  assert.equal(await env.DB.prepare("SELECT token_hash FROM sessions WHERE token_hash=?1").bind(firstHash).first(),null,"expired sessions are pruned on login");
  const secondCookie = secondLogin.headers.get("set-cookie").split(";")[0];
  await env.DB.prepare("UPDATE users SET is_active = 0 WHERE email = 'session-check@example.com'").run();
  const inactiveMe = await worker.fetch(new Request("https://example.test/api/auth/me", { headers: { cookie: secondCookie } }), env);
  assert.equal(inactiveMe.status, 401, "deactivated user loses an existing session");
  const inactiveOwner = await worker.fetch(new Request("https://example.test/api/owner", { headers: { cookie: secondCookie } }), env);
  assert.equal(inactiveOwner.status, 401, "deactivated user cannot access owner APIs");
  assert.equal((await login()).status, 401, "deactivated user cannot log in again");
});






test("login rejects null and non-object JSON safely and issues hardened session cookies", async () => {
  for (const payload of ["null", "[]", "42", '"text"']) {
    const response = await worker.fetch(new Request("https://example.test/api/auth/login", {
      method: "POST", headers: { "content-type": "application/json" }, body: payload
    }), env);
    assert.equal(response.status, 401, `non-object JSON ${payload} is rejected as invalid credentials`);
    assert.equal((await response.json()).error, "invalid_credentials");
  }

  const onboard = await call("POST", "/api/admin/onboard", {
    slug: "cookie-security", name: "Cookie Security", email: "cookie-security@example.com",
    password: "cookie-security-password-42"
  });
  assert.equal(onboard.status, 201);
  const login = await worker.fetch(new Request("https://example.test/api/auth/login", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "cookie-security@example.com", password: "cookie-security-password-42" })
  }), env);
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie");
  assert.match(cookie, /; HttpOnly/);
  assert.match(cookie, /; Secure/);
  assert.match(cookie, /; SameSite=Lax/);
  assert.ok(cookie.includes("; Path=/"));
  assert.match(cookie, /; Max-Age=604800/);
});

test("two independent restaurant owners cannot read, replace, or delete each other's menu media", async () => {
  const provisionAndLogin = async (slug, name, email, password) => {
    const created = await call("POST", "/api/admin/onboard", {
      slug, name, email, password, currency: "₺", timezone: "Europe/Istanbul"
    });
    assert.equal(created.status, 201);
    const login = await worker.fetch(new Request("https://example.test/api/auth/login", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password })
    }), env);
    assert.equal(login.status, 200);
    return login.headers.get("set-cookie").split(";")[0];
  };
  const cookieA = await provisionAndLogin("tenant-media-a", "Tenant Media A", "tenant-a@example.com", "tenant-a-password-42");
  const cookieB = await provisionAndLogin("tenant-media-b", "Tenant Media B", "tenant-b@example.com", "tenant-b-password-42");

  const saveMenu = async (slug, cookie, dishName) => {
    const response = await worker.fetch(new Request(`https://example.test/api/owner/${slug}/menu`, {
      method: "PUT", headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ sections: [{ id: "mains", title: "Основное", items: [[dishName, 300]] }] })
    }), env);
    assert.equal(response.status, 200);
    const menu = await worker.fetch(new Request(`https://example.test/api/owner/${slug}`, { headers: { cookie } }), env);
    return (await menu.json()).menu.sections[0].items[0][6];
  };
  const dishA = await saveMenu("tenant-media-a", cookieA, "Dish A");
  const dishB = await saveMenu("tenant-media-b", cookieB, "Dish B");

  const upload = async (slug, cookie, dishId, byte) => {
    const form = new FormData();
    form.append("dish_id", dishId);
    form.append("file", new Blob([Uint8Array.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0,0,13,0x49,0x48,0x44,0x52,0,0,0,1,0,0,0,1,8,6,0,0,0])], { type: "image/png" }), "dish.png");
    const response = await worker.fetch(new Request(`https://example.test/api/owner/${slug}/media`, {
      method: "POST", headers: { cookie }, body: form
    }), env);
    assert.equal(response.status, 201);
    return (await response.json()).image_url;
  };
  const imageA = await upload("tenant-media-a", cookieA, dishA, 0x41);
  const imageB = await upload("tenant-media-b", cookieB, dishB, 0x42);
  assert.ok(imageA.startsWith("/media/tenant-media-a/"));
  assert.ok(imageB.startsWith("/media/tenant-media-b/"));
  assert.notEqual(imageA, imageB);

  const publicA = (await publicMenu("tenant-media-a")).body.sections[0].items[0][5];
  const publicB = (await publicMenu("tenant-media-b")).body.sections[0].items[0][5];
  assert.equal(publicA, imageA);
  assert.equal(publicB, imageB);

  const mediaIdB = imageB.split("/").pop();
  assert.equal((await worker.fetch(new Request("https://example.test/api/owner/tenant-media-b", { headers: { cookie: cookieA } }), env)).status, 404);
  assert.equal((await worker.fetch(new Request("https://example.test/api/owner/tenant-media-b/media/" + mediaIdB, { method: "DELETE", headers: { cookie: cookieA } }), env)).status, 404);
  assert.equal((await worker.fetch(new Request("https://example.test/media/tenant-media-a/" + mediaIdB), env)).status, 404,
    "media id belonging to tenant B is not served under tenant A's URL");
  assert.equal((await worker.fetch(new Request("https://example.test/api/owner/tenant-media-b/media", {
    method: "POST", headers: { cookie: cookieA }, body: new FormData()
  }), env)).status, 404, "owner A cannot upload through tenant B's route");

  assert.equal((await worker.fetch(new Request("https://example.test" + imageA), env)).status, 200);
  assert.equal((await worker.fetch(new Request("https://example.test" + imageB), env)).status, 200);
  assert.equal(mediaStore.size, 2, "failed cross-tenant actions do not change either tenant's stored photo");
});

test("owner provisioning is atomic and reuses an existing account without changing its password", async () => {
  const first = await call("POST", "/api/admin/restaurants", { slug: "atomic-owner-one", name: "Atomic Owner One" });
  assert.equal(first.status, 201);
  const second = await call("POST", "/api/admin/restaurants", { slug: "atomic-owner-two", name: "Atomic Owner Two" });
  assert.equal(second.status, 201);

  // Force the membership insert to fail. The user insert must roll back with it.
  await env.DB.prepare(`
    CREATE TRIGGER fail_atomic_owner_membership
    BEFORE INSERT ON restaurant_users
    WHEN NEW.restaurant_id = (SELECT id FROM restaurants WHERE slug = 'atomic-owner-one')
    BEGIN SELECT RAISE(ABORT, 'forced membership failure'); END
  `).run();
  const failed = await call("POST", "/api/admin/restaurants/atomic-owner-one/owner", {
    email: "atomic-owner@example.com", password: "initial-password-strong-42"
  });
  assert.equal(failed.status, 500);
  const orphan = await env.DB.prepare("SELECT id FROM users WHERE email = 'atomic-owner@example.com'").first();
  assert.equal(orphan, null, "failed membership creation must not leave an orphan user");
  await env.DB.prepare("DROP TRIGGER fail_atomic_owner_membership").run();

  const created = await call("POST", "/api/admin/restaurants/atomic-owner-one/owner", {
    email: "atomic-owner@example.com", password: "initial-password-strong-42"
  });
  assert.equal(created.status, 201);
  const assigned = await call("POST", "/api/admin/restaurants/atomic-owner-two/owner", {
    email: "atomic-owner@example.com", password: "must-not-replace-existing-password-42"
  });
  assert.equal(assigned.status, 201);
  assert.equal((await assigned.json()).account_existing, true);

  const login = async (password) => worker.fetch(new Request("https://example.test/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "atomic-owner@example.com", password })
  }), env);
  assert.equal((await login("initial-password-strong-42")).status, 200, "existing account password remains unchanged");
  assert.equal((await login("must-not-replace-existing-password-42")).status, 401, "provisioning another restaurant never silently resets a password");

  const membershipCount = await env.DB.prepare(
    "SELECT count(*) AS n FROM restaurant_users ru JOIN users u ON u.id = ru.user_id WHERE u.email = 'atomic-owner@example.com'"
  ).first();
  assert.equal(membershipCount.n, 2, "one user can own multiple restaurants without duplicate accounts");
});

test("admin password reset is owner-scoped and revokes every existing session", async () => {
  const created = await call("POST", "/api/admin/restaurants", { slug: "password-reset-place", name: "Password Reset Place" });
  assert.equal(created.status, 201);
  const other = await call("POST", "/api/admin/restaurants", { slug: "password-reset-other", name: "Password Reset Other" });
  assert.equal(other.status, 201);
  const provision = await call("POST", "/api/admin/restaurants/password-reset-place/owner", {
    email: "password-reset@example.com", password: "old-password-strong-42"
  });
  assert.equal(provision.status, 201);

  const login = (password) => worker.fetch(new Request("https://example.test/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "password-reset@example.com", password })
  }), env);
  const before = await login("old-password-strong-42");
  assert.equal(before.status, 200);
  const cookie = before.headers.get("set-cookie").split(";")[0];

  const unauthenticated = await call("POST", "/api/admin/restaurants/password-reset-place/owner/password", {
    email: "password-reset@example.com", password: "new-password-strong-42"
  }, { token: null });
  assert.equal(unauthenticated.status, 401, "password reset requires platform admin authorization");

  const wrongTenant = await call("POST", "/api/admin/restaurants/password-reset-other/owner/password", {
    email: "password-reset@example.com", password: "new-password-strong-42"
  });
  assert.equal(wrongTenant.status, 403, "reset requires owner membership in the addressed restaurant");

  const reset = await call("POST", "/api/admin/restaurants/password-reset-place/owner/password", {
    email: "password-reset@example.com", password: "new-password-strong-42"
  });
  assert.equal(reset.status, 200);
  assert.equal((await reset.json()).sessions_revoked, true);
  assert.equal((await worker.fetch(new Request("https://example.test/api/auth/me", { headers: { cookie } }), env)).status, 401,
    "all sessions are revoked after a password reset");
  assert.equal((await login("old-password-strong-42")).status, 401, "the old password no longer works");
  assert.equal((await login("new-password-strong-42")).status, 200, "the new password works");
});

test("login rate limit blocks repeated failures by IP and email, then allows a fresh IP", async () => {
  const created = await call("POST", "/api/admin/restaurants", { slug: "ratelimit-place", name: "Rate Limit Place" });
  assert.equal(created.status, 201);
  const provision = await call("POST", "/api/admin/restaurants/ratelimit-place/owner", {
    email: "ratelimit@example.com", password: "rate-limit-password-42"
  });
  assert.equal(provision.status, 201);

  const attempt = (password, ip) => worker.fetch(new Request("https://example.test/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json", "cf-connecting-ip": ip },
    body: JSON.stringify({ email: "ratelimit@example.com", password })
  }), env);

  for (let i = 0; i < 5; i++) {
    const response = await attempt("wrong-password-" + i, "192.0.2.44");
    assert.equal(response.status, 401, "failed credentials remain indistinguishable before the threshold");
  }
  const limited = await attempt("rate-limit-password-42", "192.0.2.44");
  assert.equal(limited.status, 429, "correct credentials are blocked after repeated failures from the same IP");
  assert.equal(limited.headers.get("retry-after"), "900");
  assert.equal((await limited.json()).error, "too_many_attempts");

  const freshIp = await attempt("rate-limit-password-42", "192.0.2.45");
  assert.equal(freshIp.status, 200, "a separate legitimate IP is not locked out");
});


test("owner API returns retryable infrastructure errors without masking unrelated exceptions", async () => {
  const onboard = await call("POST", "/api/admin/onboard", {
    slug: "owner-errors", name: "Owner Errors", email: "owner-errors@example.com",
    password: "owner-errors-password-42"
  });
  assert.equal(onboard.status, 201);
  const login = await worker.fetch(new Request("https://example.test/api/auth/login", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "owner-errors@example.com", password: "owner-errors-password-42" })
  }), env);
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie").split(";")[0];

  const brokenDb = { ...env, DB: { prepare() { throw new Error("D1_ERROR: Network connection lost."); } } };
  const dbFailure = await worker.fetch(new Request("https://example.test/api/owner", { headers: { cookie } }), brokenDb);
  assert.equal(dbFailure.status, 503);
  assert.equal(dbFailure.headers.get("retry-after"), "5");
  assert.equal((await dbFailure.json()).error, "database_unavailable");

  const brokenCodePath = { ...env, DB: { prepare() { throw new Error("unexpected programming failure"); } } };
  await assert.rejects(
    worker.fetch(new Request("https://example.test/api/owner", { headers: { cookie } }), brokenCodePath),
    /unexpected programming failure/,
    "unexpected programming errors are not mislabeled as database outages"
  );

  const save = await worker.fetch(new Request("https://example.test/api/owner/owner-errors/menu", {
    method: "PUT", headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ sections: [{ id: "mains", title: "Основное", items: [["Суп", 250]] }] })
  }), env);
  assert.equal(save.status, 200);
  const menu = await worker.fetch(new Request("https://example.test/api/owner/owner-errors", { headers: { cookie } }), env);
  const dishId = (await menu.json()).menu.sections[0].items[0][6];
  const validPng = Uint8Array.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0,0,13,0x49,0x48,0x44,0x52,0,0,0,1,0,0,0,1,8,6,0,0,0]);
  const form = new FormData();
  form.append("dish_id", dishId);
  form.append("file", new Blob([validPng], { type: "image/png" }), "dish.png");
  const brokenMedia = { ...env, MEDIA: { ...env.MEDIA, put: async () => { throw new Error("simulated R2 outage"); } } };
  const mediaFailure = await worker.fetch(new Request("https://example.test/api/owner/owner-errors/media", {
    method: "POST", headers: { cookie }, body: form
  }), brokenMedia);
  assert.equal(mediaFailure.status, 503);
  assert.equal(mediaFailure.headers.get("retry-after"), "5");
  assert.equal((await mediaFailure.json()).error, "media_storage_unavailable");
});


test("platform admin authentication failures are rate limited by client IP", async () => {
  let attempts = 0;
  const limitedEnv = {
    ...env,
    ADMIN_AUTH_RATE_LIMITER: {
      limit: async ({ key }) => {
        assert.equal(key, "192.0.2.90");
        attempts++;
        return { success: attempts <= 2 };
      }
    }
  };

  const authorized = await call("GET", "/api/admin/unknown", undefined, {
    e: limitedEnv, headers: { "cf-connecting-ip": "192.0.2.90" }
  });
  assert.equal(authorized.status, 404, "valid admin credentials do not consume the failed-authentication budget");
  assert.equal(attempts, 0);

  for (let i = 0; i < 2; i++) {
    const denied = await call("GET", "/api/admin/unknown", undefined, {
      token: "wrong-token-" + i, e: limitedEnv, headers: { "cf-connecting-ip": "192.0.2.90" }
    });
    assert.equal(denied.status, 401);
  }
  const blocked = await call("GET", "/api/admin/unknown", undefined, {
    token: "another-wrong-token", e: limitedEnv, headers: { "cf-connecting-ip": "192.0.2.90" }
  });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get("retry-after"), "60");
  assert.equal((await blocked.json()).error, "too_many_attempts");
});

test("admin API fails closed when authentication rate limiting is not configured", async () => {
  const missingLimiter = { ...env, ADMIN_AUTH_RATE_LIMITER: undefined };
  const response = await call("GET", "/api/admin/unknown", undefined, {
    token: "wrong-token", e: missingLimiter
  });
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "admin_rate_limit_unavailable");
});


test("admin API returns retryable database errors without leaking internals", async () => {
  const brokenDb = { ...env, DB: { prepare() { throw new Error("D1_ERROR: Network connection lost."); } } };
  const response = await call("POST", "/api/admin/restaurants", {
    slug: "admin-db-outage", name: "Unavailable"
  }, { e: brokenDb });
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("retry-after"), "5");
  const body = await response.json();
  assert.equal(body.error, "database_unavailable");
  assert.equal(body.message, "Database temporarily unavailable");
  assert.equal(JSON.stringify(body).includes("simulated admin database outage"), false);
});


test("authentication API returns retryable database errors without exposing internals", async () => {
  const brokenDb = { ...env, DB: { prepare() { throw new Error("D1_ERROR: Network connection lost."); } } };
  const response = await worker.fetch(new Request("https://example.test/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "any@example.com", password: "irrelevant-password" })
  }), brokenDb);
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("retry-after"), "5");
  assert.equal((await response.json()).error, "database_unavailable");
});


test("public restaurant page lookup returns a retryable error when D1 is unavailable", async () => {
  const created = await call("POST", "/api/admin/restaurants", {
    slug: "page-db-outage", name: "Page DB Outage"
  });
  assert.equal(created.status, 201);
  const brokenDb = { ...env, DB: { prepare() { throw new Error("D1_ERROR: Network connection lost."); } } };
  const response = await worker.fetch(new Request("https://example.test/page-db-outage"), brokenDb);
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("retry-after"), "5");
  assert.equal((await response.json()).error, "database_unavailable");
});


test("analytics: opt-in counters, real D1 aggregation, tenant isolation and tier enforcement", async () => {
  const slug="analytics-test";
  const email="analytics-owner@example.com",password="analytics-password-123!";
  assert.equal((await call("POST","/api/admin/onboard",{slug,name:"Analytics Cafe",email,password,timezone:"Europe/Istanbul"})).status,201);
  assert.equal((await call("PUT","/api/admin/restaurants/"+slug+"/menu",{sections:[{id:"test-food",title:"Закуски",group:"kitchen",visible:true,items:[["Test dish",290,null,null,null]]}]})).status,200);
  const login=await call("POST","/api/auth/login",{email,password});
  assert.equal(login.status,200);
  const cookie=login.headers.get("set-cookie").split(";")[0];
  const auth={token:null,headers:{cookie}};
  // Test compatibility for tenants created before the managed-plan migration.
  await env.DB.prepare("UPDATE restaurants SET plan_key = NULL WHERE slug = ?1").bind(slug).run();
  const reportPath="/api/owner/"+slug+"/analytics?days=7";
  const eventPath="/api/public/"+slug+"/analytics";
  const event=(kind,subject_id,headers={})=>call("POST",eventPath,{kind,subject_id},{token:null,headers:{origin:"https://example.test",referer:"https://example.test/"+slug,...headers}});
  const setLevel=level=>call("PUT","/api/admin/restaurants/"+slug+"/analytics",{level});
  const report=async()=>{const r=await call("GET",reportPath,undefined,auth);assert.equal(r.status,200);return r.json();};
  const publicData=await publicMenu(slug);
  const dishId=publicData.body.sections[0].items[0][6];
  assert.ok(dishId);
  assert.equal(publicData.body.restaurant.analytics_level,"off");
  assert.equal((await event("view")).status,204);
  assert.deepEqual(await report(),{level:"off"});
  assert.equal((await call("PUT","/api/admin/restaurants/"+slug+"/analytics",{level:"advanced"},auth)).status,401);
  assert.equal((await setLevel("invalid")).status,422);
  assert.equal((await setLevel("basic")).status,200);
  const blockedEnv={...env,ANALYTICS_VIEW_LIMITER:{limit:async({key})=>{assert.equal(key,"192.0.2.1");return {success:false};}}};
  const blocked=await call("POST",eventPath,{kind:"view"},{token:null,e:blockedEnv,headers:{origin:"https://example.test","cf-connecting-ip":"192.0.2.1"}});
  assert.equal(blocked.status,429);assert.equal(blocked.headers.get("retry-after"),"60");
  const unavailable=await call("POST",eventPath,{kind:"view"},{token:null,e:{...env,ANALYTICS_VIEW_LIMITER:undefined},headers:{origin:"https://example.test"}});
  assert.equal(unavailable.status,503);
  const blockedAction=await call("POST",eventPath,{kind:"category",subject_id:"test-food"},{token:null,e:{...env,ANALYTICS_ACTION_LIMITER:{limit:async()=>({success:false})}},headers:{origin:"https://example.test"}});
  assert.equal(blockedAction.status,429);
  assert.equal((await event("view")).status,204);
  assert.equal((await event("view")).status,204);
  assert.equal((await event("category","test-food")).status,204);
  assert.equal((await event("view",null,{origin:"https://evil.test"})).status,403);
  assert.equal((await event("view",null,{referer:"https://example.test/api/owner/"+slug+"/preview?template=warm"})).status,403);
  const basic=await report();
  assert.equal(basic.level,"basic");assert.equal(basic.total,2);assert.equal(basic.timezone,"Europe/Istanbul");
  assert.equal(basic.daily.length,7);assert.equal(basic.hourly.length,24);
  assert.equal(basic.daily.reduce((n,x)=>n+x.count,0),2);
  assert.equal(basic.hourly.reduce((n,x)=>n+x.count,0),2);
  assert.equal(basic.categories,undefined);
  assert.equal((await call("GET",reportPath,undefined,{token:null})).status,401);
  assert.equal((await call("GET","/api/owner/luna/analytics",undefined,auth)).status,404);
  assert.equal((await call("GET","/api/owner/"+slug+"/analytics?days=999",undefined,auth)).status,422);
  assert.equal((await setLevel("advanced")).status,200);
  assert.equal((await event("category","test-food")).status,204);
  assert.equal((await event("category","test-food")).status,204);
  assert.equal((await event("category","foreign-category")).status,204);
  assert.equal((await event("cart_add",dishId)).status,204);
  assert.equal((await call("PUT","/api/admin/restaurants/"+slug+"/cart",{enabled:true})).status,200);
  assert.equal((await event("cart_add",dishId)).status,204);
  assert.equal((await event("cart_add",dishId)).status,204);
  assert.equal((await event("cart_add","foreign-dish")).status,204);
  assert.equal((await event("view")).status,204);
  const advanced=await report();
  assert.equal(advanced.total,3);assert.equal(advanced.previous_total,0);
  assert.equal(advanced.categories.length,1);assert.equal(advanced.categories[0].count,2);
  assert.equal(advanced.cart_additions.length,1);assert.equal(advanced.cart_additions[0].count,2);
  const monthly=await call("GET","/api/owner/"+slug+"/analytics?days=30",undefined,auth);
  assert.equal((await monthly.json()).daily.length,30);
  assert.equal((await event("unknown")).status,422);
  assert.equal((await setLevel("off")).status,200);
  assert.equal((await event("view")).status,204);
  assert.deepEqual(await report(),{level:"off"});
  assert.equal((await setLevel("basic")).status,200);
  assert.equal((await report()).total,3);
});


test("managed plans: onboarding, atomic feature transitions, owner read-only access and preservation of menu content",async()=>{
  const slug="managed-plan-test",email="plans-owner@example.com",password="plans-password-123!";
  const created=await call("POST","/api/admin/onboard",{slug,name:"Plans Cafe",email,password,plan_key:"premium"});
  assert.equal(created.status,201);
  const initial=(await created.json()).restaurant;
  assert.equal(initial.plan_key,"premium");assert.equal(initial.cart_enabled,true);assert.equal(initial.analytics_level,"advanced");
  const login=await call("POST","/api/auth/login",{email,password});
  assert.equal(login.status,200);
  const cookie=login.headers.get("set-cookie").split(";")[0];
  const auth={token:null,headers:{cookie}};
  const ownerPath="/api/owner/"+slug;
  const planPath="/api/admin/restaurants/"+slug+"/plan";
  const reportPath=ownerPath+"/analytics?days=7";
  const update=plan_key=>call("PUT",planPath,{plan_key});
  assert.equal((await call("PUT",ownerPath+"/menu",{sections:[{id:"food-menu",title:"Menu",group:"kitchen",items:[["Dish",290,"180 g","Description","New"]]}]},auth)).status,200);
  const beforeMenu=(await publicMenu(slug)).body;
  const beforeId=beforeMenu.sections[0].items[0][6];assert.ok(beforeId);
  const beforeRow=await env.DB.prepare("SELECT id, slug FROM restaurants WHERE slug = ?1").bind(slug).first();
  assert.equal((await call("GET",planPath,undefined,auth)).status,401);
  assert.equal((await call("PUT",planPath,{plan_key:"start"},auth)).status,401);
  assert.equal((await call("PUT",ownerPath+"/plan",{plan_key:"premium"},auth)).status,404);
  assert.equal((await call("PUT",planPath,{plan_key:"invalid"})).status,422);
  assert.equal((await call("PUT",planPath,{plan_key:"__proto__"})).status,422);
  assert.equal((await call("PUT",planPath,{plan_key:null})).status,422);
  assert.equal((await call("POST","/api/admin/restaurants",{slug:"invalid-plan-cafe",name:"Invalid",plan_key:"unknown"})).status,422);
  assert.equal((await call("PUT","/api/admin/restaurants/cartel/plan",{plan_key:"premium"})).status,409);
  for(const [plan_key,cart_enabled,analytics_level] of [["start",false,"off"],["business",true,"basic"],["premium",true,"advanced"],["start",false,"off"]]){
    const changed=await update(plan_key);assert.equal(changed.status,200);
    assert.deepEqual(await changed.json(),{ok:true,restaurant:slug,plan_key,cart_enabled,analytics_level});
    const state=await call("GET",planPath);assert.equal(state.status,200);
    assert.deepEqual(await state.json(),{restaurant:slug,plan_key,cart_enabled,analytics_level,legacy_locked:false});
    const owner=await call("GET",ownerPath,undefined,auth);assert.equal(owner.status,200);
    const ownerRestaurant=(await owner.json()).menu.restaurant;
    assert.equal(ownerRestaurant.plan_key,plan_key);assert.equal(ownerRestaurant.cart_enabled,cart_enabled);assert.equal(ownerRestaurant.analytics_level,analytics_level);
    const live=(await publicMenu(slug)).body;
    assert.equal(live.restaurant.cart_enabled,cart_enabled);assert.equal(live.restaurant.analytics_level,analytics_level);
    assert.deepEqual(live.sections,beforeMenu.sections);
    assert.equal(live.sections[0].items[0][6],beforeId);
    assert.equal(live.restaurant.id,beforeMenu.restaurant.id);
    const report=await call("GET",reportPath,undefined,auth);assert.equal(report.status,200);assert.equal((await report.json()).level,analytics_level);
    assert.equal((await call("PUT","/api/admin/restaurants/"+slug+"/cart",{enabled:!cart_enabled})).status,409);
    assert.equal((await call("PUT","/api/admin/restaurants/"+slug+"/analytics",{level:analytics_level==="off"?"basic":"off"})).status,409);
    const selected=await call("PUT",ownerPath+"/template",{template_key:"warm"},auth);assert.equal(selected.status,200);
    assert.equal((await publicMenu(slug)).body.restaurant.template_key,"warm");
  }
  const afterRow=await env.DB.prepare("SELECT id, slug FROM restaurants WHERE slug = ?1").bind(slug).first();
  assert.deepEqual(afterRow,beforeRow);
  await assert.rejects(env.DB.prepare("UPDATE restaurants SET cart_enabled = 1 WHERE slug = ?1").bind(slug).run(),/plan_features_mismatch/);
  // Old restaurants keep their actual configuration until an explicit assignment.
  const legacy=await call("GET","/api/admin/restaurants/luna/plan");assert.equal(legacy.status,200);assert.equal((await legacy.json()).plan_key,null);
});


test("billing: calendar months and Moscow calendar boundary",()=>{
  assert.equal(addMonth("2027-01-31"),"2027-02-28");
  assert.equal(addMonth("2028-01-31"),"2028-02-29");
  assert.equal(addMonth("2026-12-31"),"2027-01-31");
  assert.equal(billingDay(new Date("2026-12-31T21:00:00Z")),"2027-01-01");
});

test("billing: admin-only directory, actual receipts, idempotent periods and plan changes",async()=>{
  const slug="billing-test",email="billing-owner@example.com",password="billing-password-123!";
  const created=await call("POST","/api/admin/onboard",{slug,name:"Billing Test Cafe",email,password,plan_key:"business"});
  assert.equal(created.status,201);
  const login=await call("POST","/api/auth/login",{email,password});
  assert.equal(login.status,200);
  const cookie=login.headers.get("set-cookie").split(";")[0];
  const auth={token:null,headers:{cookie}};
  const path="/api/admin/restaurants/"+slug+"/billing";
  const list="/api/admin/restaurants";
  const read=async()=>{const r=await call("GET",path);assert.equal(r.status,200);return r.json();};
  assert.equal((await call("GET",list,undefined,auth)).status,401);
  assert.equal((await call("GET",path,undefined,auth)).status,401);
  assert.equal((await call("POST",path,{},auth)).status,401);
  assert.equal((await call("GET","/api/admin/restaurants/not-found/billing")).status,404);
  assert.equal((await call("GET",list+"?status=bad")).status,422);
  const before=await read();
  assert.equal(before.billing_status,"untracked");
  assert.equal(before.service_until,null);
  assert.equal(before.connection_rub,7900);assert.equal(before.monthly_rub,690);
  const listBefore=await (await call("GET",list+"?q=billing-test&status=untracked")).json();
  assert.equal(listBefore.restaurants.length,1);
  assert.equal(listBefore.restaurants[0].slug,slug);
  assert.equal(listBefore.summary.received_rub,0);
  const original=(await publicMenu(slug)).body;
  const connection={id:crypto.randomUUID(),kind:"connection",expected_plan:"business",expected_amount_rub:7900,expected_until:null};
  assert.equal((await call("POST",path,{...connection,expected_amount_rub:1})).status,409);
  assert.equal((await call("POST",path,{...connection,id:"bad"})).status,422);
  assert.equal((await call("POST",path,{...connection,kind:"renewal",expected_amount_rub:690})).status,409);
  const first=await call("POST",path,connection);assert.equal(first.status,200);
  const paid=await first.json();
  assert.equal(paid.billing_status,"paid");assert.equal(paid.payments.length,1);
  assert.equal(paid.payments[0].amount_rub,7900);
  assert.equal(paid.service_until,addMonth(paid.today));
  const same=await call("POST",path,connection);assert.equal(same.status,200);
  assert.equal((await same.json()).payments.length,1);
  assert.equal((await call("POST",path,{...connection,id:crypto.randomUUID()})).status,409);
  assert.equal((await call("PUT","/api/admin/restaurants/"+slug+"/plan",{plan_key:"premium"})).status,200);
  const renewal={id:crypto.randomUUID(),kind:"renewal",expected_plan:"premium",expected_amount_rub:990,expected_until:paid.service_until};
  assert.equal((await call("POST",path,{...renewal,expected_plan:"business",expected_amount_rub:690})).status,409);
  const renewed=await call("POST",path,renewal);assert.equal(renewed.status,200);
  const result=await renewed.json();
  assert.equal(result.service_until,addMonth(paid.service_until));
  assert.equal(result.payments.length,2);
  assert.equal(result.payments[0].amount_rub,990);
  assert.equal(result.payments[1].amount_rub,7900);
  assert.equal((await call("POST",path,{...renewal,id:crypto.randomUUID()})).status,409);
  assert.equal((await call("POST",path,renewal)).status,200);
  const directory=await (await call("GET",list+"?q=Billing%20Test&status=paid")).json();
  assert.equal(directory.restaurants.length,1);
  assert.equal(directory.summary.received_rub,8890);
  assert.equal(directory.summary.monthly_expected_rub,990);
  assert.deepEqual((await publicMenu(slug)).body.sections,original.sections);
  assert.equal((await publicMenu(slug)).body.restaurant.id,original.restaurant.id);
  const overdueAt=new Date(result.service_until+"T12:00:00Z");
  const overdue=await restaurantBilling(env,slug,overdueAt);
  assert.equal(overdue.billing_status,"overdue");
  assert.equal((await publicMenu(slug)).status,200);
  const oldList=await listRestaurants(env,new URL("https://example.test/?q=billing-test&status=overdue"),overdueAt);
  assert.equal(oldList.restaurants.length,1);assert.equal(oldList.summary.overdue,1);
  const later=await recordPayment(env,slug,{...renewal,id:crypto.randomUUID(),expected_until:result.service_until},new Date("2030-01-31T12:00:00Z"));
  assert.equal(later.data.service_until,"2030-02-28");assert.equal(later.data.payments[0].service_from,"2030-01-31");
  assert.equal((await call("PUT","/api/admin/restaurants/"+slug+"/status",{is_active:false})).status,200);
  const disabled=await read();
  assert.equal((await call("POST",path,{...renewal,id:crypto.randomUUID(),expected_until:disabled.service_until})).status,409);
  const legacy=await (await call("GET","/api/admin/restaurants/cartel/billing")).json();
  assert.equal(legacy.legacy_locked,true);
  assert.equal((await call("POST","/api/admin/restaurants/cartel/billing",connection)).status,409);
});

test("bounded body reads reject oversized unannounced streams before parsing",async()=>{
  const {readBoundedBytes,BodyTooLarge}=await import("../src/request-body.js");
  const bytes=new Uint8Array(1024);
  const stream=()=>new ReadableStream({start(controller){controller.enqueue(bytes);controller.enqueue(bytes);controller.close();}});
  const request=new Request("https://example.test",{method:"POST",body:stream(),duplex:"half"});
  await assert.rejects(readBoundedBytes(request,1024),BodyTooLarge);
  const exact=await readBoundedBytes(new Request("https://example.test",{method:"POST",body:stream(),duplex:"half"}),2048);
  assert.equal(exact.length,2048);
  const oversize=await call("POST","/api/admin/restaurants",{name:"x".repeat(256*1024),slug:"oversize-test"});
  assert.equal(oversize.status,413);
});

test("PREMIUM branding is tenant-scoped, validated and hidden on downgrade",async()=>{
  const slug="brand-test",email="branding-owner@example.com",password="branding-password-123!";
  const created=await call("POST","/api/admin/onboard",{slug,name:"Brand Cafe",email,password,plan_key:"premium"});
  assert.equal(created.status,201);
  const login=await call("POST","/api/auth/login",{email,password});assert.equal(login.status,200);
  const cookie=login.headers.get("set-cookie").split(";")[0],auth={token:null,headers:{cookie}};
  const path="/api/owner/"+slug+"/branding";
  const logo="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/pN8AAAAASUVORK5CYII=";
  const brand={subtitle:"Сезонное меню",accent:"#123456",logo};
  assert.equal((await call("PUT",path,brand,{token:null})).status,401);
  assert.equal((await call("PUT","/api/owner/luna/branding",brand,auth)).status,404);
  assert.equal((await call("PUT",path,{...brand,accent:"url(evil)"},auth)).status,422);
  assert.equal((await call("PUT",path,{...brand,logo:"data:image/svg+xml;base64,PHN2Zz4="},auth)).status,422);
  assert.equal((await call("PUT",path,{...brand,subtitle:"x".repeat(81)},auth)).status,422);
  const before=(await publicMenu(slug)).body;
  const saved=await call("PUT",path,brand,auth);assert.equal(saved.status,200);assert.deepEqual((await saved.json()).branding,brand);
  const owner=await call("GET","/api/owner/"+slug,undefined,auth);assert.deepEqual((await owner.json()).menu.restaurant.branding,brand);
  const after=(await publicMenu(slug)).body;
  assert.deepEqual(after.restaurant.branding,brand);assert.deepEqual(after.sections,before.sections);assert.equal(after.restaurant.id,before.restaurant.id);
  assert.equal((await call("PUT","/api/admin/restaurants/"+slug+"/plan",{plan_key:"start"})).status,200);
  assert.equal((await call("PUT",path,brand,auth)).status,403);
  assert.equal((await publicMenu(slug)).body.restaurant.branding,undefined);
  assert.equal((await call("PUT","/api/admin/restaurants/"+slug+"/plan",{plan_key:"premium"})).status,200);
  assert.deepEqual((await publicMenu(slug)).body.restaurant.branding,brand);
  assert.equal((await call("PUT",path,{subtitle:null,accent:null,logo:null},auth)).status,200);
  assert.equal((await publicMenu(slug)).body.restaurant.branding,undefined);
});

test("owner publication rejects stale drafts and a concurrent revision inside the actual D1 transaction",async()=>{
  const slug="revision-audit",email="revision-audit@example.com",password="revision-audit-password-123";
  assert.equal((await call("POST","/api/admin/onboard",{slug,name:"Revision Cafe",email,password})).status,201);
  const login=await call("POST","/api/auth/login",{email,password},{token:null,headers:{"cf-connecting-ip":"192.0.2.187"}});
  assert.equal(login.status,200);const cookie=login.headers.get("set-cookie").split(";")[0],auth={token:null,headers:{cookie}};
  const path="/api/owner/"+slug;
  const read=async()=>{const r=await call("GET",path,undefined,auth);assert.equal(r.status,200);return (await r.json()).menu;};
  const first=await read();assert.ok(Number.isSafeInteger(first.version));
  assert.equal((await call("PUT",path+"/menu",{expected_version:first.version,sections:[{id:"food",title:"Menu",items:[["Soup",250]]}]},auth)).status,200);
  const draft=await read();assert.ok(draft.version>first.version);
  const stale=await call("PUT",path+"/menu",{expected_version:first.version,sections:[]},auth);
  assert.equal(stale.status,409);assert.equal((await stale.json()).error,"menu_revision_conflict");
  assert.equal((await call("PUT",path+"/menu",{expected_version:null,sections:[]},auth)).status,422);
  assert.deepEqual((await read()).sections,draft.sections);
  // Inject a committed revision change immediately before the guarded write batch.
  const id=(await env.DB.prepare("SELECT id FROM restaurants WHERE slug=?1").bind(slug).first()).id;
  let injected=false;
  const racedEnv={...env,DB:{prepare:sql=>env.DB.prepare(sql),batch:async statements=>{
    if(!injected){injected=true;await env.DB.prepare("UPDATE menu_snapshots SET version=version+1 WHERE restaurant_id=?1").bind(id).run();}
    return env.DB.batch(statements);
  }}};
  const raced=await call("PUT",path+"/menu",{expected_version:draft.version,sections:[]},{...auth,e:racedEnv});
  assert.equal(raced.status,409);assert.equal((await raced.json()).error,"menu_revision_conflict");
  assert.deepEqual((await read()).sections,draft.sections);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM menu_write_guards").first()).n,0);
  const current=await read();
  const dishId=current.sections[0].items[0][6];
  const image=Uint8Array.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0,0,13,0x49,0x48,0x44,0x52,0,0,0,1,0,0,0,1,8,6,0,0,0]);
  const upload=async e=>{const form=new FormData();form.append("dish_id",dishId);form.append("file",new Blob([image],{type:"image/png"}),"audit.png");return worker.fetch(new Request("https://example.test"+path+"/media",{method:"POST",headers:{cookie},body:form}),e);};
  assert.equal((await upload(env)).status,201);
  const withPhoto=await read(),originalUrl=withPhoto.sections[0].items[0][5],keys=[...mediaStore.keys()].sort();
  injected=false;
  const photoRace=await upload(racedEnv);
  assert.equal(photoRace.status,409);assert.equal((await photoRace.json()).error,"menu_revision_conflict");
  assert.equal((await read()).sections[0].items[0][5],originalUrl);
  assert.deepEqual([...mediaStore.keys()].sort(),keys,"failed replacement removes only the newly staged object");
  assert.equal((await call("PUT",path+"/menu",{expected_version:current.version,sections:[]},auth)).status,409,"photo changes invalidate older drafts");
  assert.equal((await worker.fetch(new Request("https://example.test"+originalUrl),env)).status,200);
});
test("authentication rejects cross-origin login/logout and oversized streamed bodies",async()=>{
  for(const path of ["/api/auth/login","/api/auth/logout"]){
    const r=await call("POST",path,{email:"x@example.test",password:"password"},{token:null,headers:{origin:"https://other.example"}});
    assert.equal(r.status,403);
  }
  const stream=new ReadableStream({start(c){c.enqueue(new Uint8Array(4096));c.enqueue(new Uint8Array(4097));c.close();}});
  const r=await worker.fetch(new Request("https://example.test/api/auth/login",{method:"POST",headers:{"content-type":"application/json"},body:stream,duplex:"half"}),env);
  assert.equal(r.status,413);
});

test("photo retirement permits recovery of the previous D1 reference and protects admin replacement",async()=>{
  const slug="media-recovery",email="media-recovery@example.com",password="media-recovery-password-123";
  assert.equal((await call("POST","/api/admin/onboard",{slug,name:"Media Recovery",email,password})).status,201);
  const login=await call("POST","/api/auth/login",{email,password},{token:null,headers:{"cf-connecting-ip":"192.0.2.188"}});
  assert.equal(login.status,200);
  const cookie=login.headers.get("set-cookie").split(";")[0],auth={token:null,headers:{cookie}},path="/api/owner/"+slug;
  assert.equal((await call("PUT",path+"/menu",{sections:[{id:"food",title:"Menu",items:[["Soup",250]]}]},auth)).status,200);
  const menu=(await (await call("GET",path,undefined,auth)).json()).menu,dishId=menu.sections[0].items[0][6];
  const png=Uint8Array.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0,0,13,0x49,0x48,0x44,0x52,0,0,0,1,0,0,0,1,8,6,0,0,0]);
  async function upload(){const form=new FormData();form.append("dish_id",dishId);form.append("file",new Blob([png],{type:"image/png"}),"test.png");const r=await worker.fetch(new Request("https://example.test"+path+"/media",{method:"POST",headers:{cookie},body:form}),env);assert.equal(r.status,201);return (await r.json()).image_url;}
  const oldUrl=await upload(),oldId=oldUrl.split("/").pop();
  const row=await env.DB.prepare("SELECT * FROM media WHERE id=?1").bind(oldId).first();
  const newUrl=await upload(),newId=newUrl.split("/").pop();
  assert.notEqual(oldUrl,newUrl);
  assert.ok(mediaStore.has(row.r2_key));
  assert.equal((await worker.fetch(new Request("https://example.test"+oldUrl),env)).status,404);
  assert.ok(await env.DB.prepare("SELECT r2_key FROM retired_media WHERE r2_key=?1").bind(row.r2_key).first());
  // Simulate restoration of only this disposable tenant's metadata, using the
  // original immutable key. The actual R2 object is not reconstructed.
  await env.DB.batch([
    env.DB.prepare("DELETE FROM media WHERE restaurant_id=?1 AND id=?2").bind(row.restaurant_id,newId),
    env.DB.prepare("INSERT INTO media(id,restaurant_id,dish_id,r2_key,mime_type,byte_size,alt_text,created_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)").bind(row.id,row.restaurant_id,row.dish_id,row.r2_key,row.mime_type,row.byte_size,row.alt_text,row.created_at)
  ]);
  const restored=await worker.fetch(new Request("https://example.test"+oldUrl),env);
  assert.equal(restored.status,200);assert.deepEqual(new Uint8Array(await restored.arrayBuffer()),png);
  assert.equal((await call("PUT","/api/admin/restaurants/"+slug+"/menu",{sections:[{id:"food",title:"New menu",items:[["Tea",150]]}]})).status,200);
  assert.equal((await worker.fetch(new Request("https://example.test"+oldUrl),env)).status,404);
  assert.ok(mediaStore.has(row.r2_key));
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM retired_media WHERE restaurant_id=?1").bind(row.restaurant_id).first()).n,2);
});


test("v3 offers: immutable legacy prices, FREE caps, feature transitions and first monthly payment", async()=>{
  const slug="offer-v3-test",email="offer-v3-owner@example.com",password="offer-v3-password-123!";
  const admin="/api/admin/restaurants/"+slug,owner="/api/owner/"+slug;
  const created=await call("POST","/api/admin/onboard",{slug,name:"V3 Cafe",email,password,offer_version:3,plan_key:"free"});
  assert.equal(created.status,201);assert.equal((await created.json()).restaurant.dish_limit,15);
  const login=await call("POST","/api/auth/login",{email,password});assert.equal(login.status,200);
  const auth={token:null,headers:{cookie:login.headers.get("set-cookie").split(";")[0]}};
  const read=async()=> (await (await call("GET",owner,undefined,auth)).json()).menu;
  const dishes=n=>Array.from({length:n},(_,i)=>["Item "+i,100]);
  const save=n=>call("PUT",owner+"/menu",{sections:[{id:"food-menu",title:"Food",group:"kitchen",items:dishes(n)}]},auth);
  assert.equal((await read()).restaurant.plan_key,"free");
  assert.equal((await save(16)).status,409);assert.equal((await save(15)).status,200);
  // Replacing a full menu at the limit must not spuriously fail.
  assert.equal((await save(15)).status,200);
  const before=(await read()).sections;
  const addPath=admin+"/categories/food-menu/dishes";
  const add=await call("POST",addPath,{dishes:[{name:"Overflow",price:100}]});assert.equal(add.status,409);
  const replace=await call("PUT",admin+"/menu",{sections:[{id:"food-menu",title:"Food",group:"kitchen",items:Array.from({length:16},(_,i)=>({name:"New "+i,price:100}))}]});assert.equal(replace.status,409);
  assert.deepEqual((await read()).sections,before);
  assert.equal((await call("PUT",owner+"/template",{template_key:"luxury"},auth)).status,403);
  assert.equal((await call("GET",owner+"/preview?template=luxury",undefined,auth)).status,403);
  assert.equal((await call("PUT",owner+"/branding",{subtitle:"No",accent:null,logo:null},auth)).status,403);
  assert.equal((await call("PUT",admin+"/cart",{enabled:true})).status,409);
  const bill=async()=> (await (await call("GET",admin+"/billing")).json());
  const freeBill=await bill();assert.equal(freeBill.monthly_rub,0);assert.equal(freeBill.connection_rub,0);assert.equal(freeBill.billing_status,"free");
  const pay=(plan,amount,until=null,kind="renewal")=>call("POST",admin+"/billing",{id:crypto.randomUUID(),kind,expected_plan:plan,expected_amount_rub:amount,expected_until:until});
  assert.equal((await pay("free",0)).status,409);
  const change=plan_key=>call("PUT",admin+"/plan",{plan_key,offer_version:3});
  assert.equal((await change("start")).status,200);const start=(await read()).restaurant;assert.equal(start.cart_enabled,true);assert.equal(start.analytics_level,"off");assert.equal(start.dish_limit,100);
  assert.equal((await bill()).monthly_rub,990);assert.equal((await pay("start",0,null,"connection")).status,409);
  const first=await pay("start",990);assert.equal(first.status,200);assert.equal((await first.json()).payments[0].amount_rub,990);
  assert.equal((await save(16)).status,200);assert.equal((await change("free")).status,409);assert.equal((await read()).restaurant.plan_key,"start");
  assert.equal((await change("business")).status,200);assert.equal((await bill()).monthly_rub,1900);assert.equal((await read()).restaurant.dish_limit,300);
  assert.equal((await call("PUT",owner+"/branding",{subtitle:"Brand",accent:"#225533",logo:null},auth)).status,200);assert.equal((await publicMenu(slug)).body.restaurant.branding.subtitle,"Brand");
  assert.equal((await change("premium")).status,200);assert.equal((await bill()).monthly_rub,2900);assert.equal((await read()).restaurant.dish_limit,500);
  assert.equal((await call("PUT",admin+"/plan",{plan_key:"start",offer_version:1})).status,409);
  const old=await (await call("GET","/api/admin/restaurants/billing-test/billing")).json();assert.equal(old.monthly_rub,990);assert.equal(old.connection_rub,11900);
});

test("Turkey keeps payment recording disabled until local prices are approved",async()=>{
 const response=await call("POST","/api/admin/restaurants/billing-test/billing",{}, {e:{...env,MARKET:"TR"}});
 assert.equal(response.status,409);
 assert.equal((await response.json()).error,"turkish_billing_pending");
});

test("TR provisioning defaults to offer v3, blocks old offers and enforces FREE caps",async()=>{
 const e={...env,MARKET:"TR"},opts={e};
 const created=await call("POST","/api/admin/restaurants",{slug:"tr-default-create",name:"Test Kafe"},opts);
 assert.equal(created.status,201);const r=(await created.json()).restaurant;
 assert.equal(r.plan_key,"free");assert.equal(r.offer_version,3);assert.equal(r.dish_limit,15);assert.equal(r.currency,"₺");
 const owner={slug:"tr-default-owner",name:"Test Kafe",email:"tr-default-owner@example.invalid",password:"tr-test-password-1234"};
 const onboard=await call("POST","/api/admin/onboard",owner,opts);assert.equal(onboard.status,201);assert.equal((await onboard.json()).restaurant.plan_key,"free");
 for(const route of ["/api/admin/restaurants","/api/admin/onboard"]){
  const rejected=await call("POST",route,{...owner,slug:"tr-legacy-blocked",offer_version:1,plan_key:"start"},opts);
  assert.equal(rejected.status,422);assert.equal((await rejected.json()).field,"offer_version");
  assert.equal(await e.DB.prepare("SELECT id FROM restaurants WHERE slug='tr-legacy-blocked'").first(),null);
 }
 const admin="/api/admin/restaurants/tr-default-create";
 assert.equal((await call("PUT",admin+"/cart",{enabled:true},opts)).status,409);
 assert.equal((await call("PUT",admin+"/analytics",{level:"basic"},opts)).status,409);
 const over=await call("PUT",admin+"/menu",{sections:[{id:"test",title:"Yemekler",items:Array.from({length:16},(_,i)=>["Ürün "+i,100])}]},opts);
 assert.equal(over.status,409);assert.equal((await over.json()).error,"dish_limit_exceeded");
 assert.equal((await (await call("GET","/api/public/tr-default-create/menu",undefined,opts)).json()).sections.length,0);
 const start=await call("POST","/api/admin/restaurants",{slug:"tr-bistro-create",name:"Bistro",plan_key:"start",template_key:"bistro"},opts);
 assert.equal(start.status,201);const sr=(await start.json()).restaurant;assert.equal(sr.cart_enabled,true);assert.equal(sr.dish_limit,100);
});

test("TR directory and billing ignore legacy ledger data, use Istanbul date, and never record a payment",async()=>{
 const e={...env,MARKET:"TR"},opts={e};
 // The earlier legacy fixture has payments; TR must not leak any old receipt.
 const legacy=await restaurantBilling(env,"billing-test");
 assert.ok(legacy&&legacy.payments.length>0);
 const tr=await restaurantBilling(e,"billing-test",new Date("2026-12-20T22:30:00Z"));
 assert.equal(tr.today,"2026-12-21");assert.deepEqual(tr.payments,[]);assert.equal(tr.service_until,null);assert.equal(tr.monthly_rub,null);
 assert.equal(tr.billing_status,"untracked");
 const list=await listRestaurants(e,new URL("https://example.test/?status=paid"));
 assert.deepEqual(list.restaurants,[]);assert.equal(list.summary.received_rub,null);assert.equal(list.summary.monthly_expected_rub,null);
 const free=await listRestaurants(e,new URL("https://example.test/?status=free&q=tr-default-create"));
 assert.equal(free.restaurants.length,1);assert.equal(free.restaurants[0].monthly_rub,0);
 const details=await call("GET","/api/admin/restaurants/billing-test/billing",undefined,opts);
 assert.equal(details.status,200);assert.deepEqual((await details.json()).payments,[]);
 assert.deepEqual(await recordPayment(e,"billing-test",{}),{error:"turkish_billing_pending",status:409});
});
