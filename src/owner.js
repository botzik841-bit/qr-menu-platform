import { brandingFor, validateBranding } from "./branding.js";
import { BodyTooLarge, readBoundedText, readBoundedBytes } from "./request-body.js";
import { getSessionUser } from "./auth.js";
import { snapshotStatement } from "./snapshot.js";
import { analyticsLevel, readMenuAnalytics } from "./analytics.js";
import { rowPlan, canBrand } from "./plans.js";

function json(data, status = 200, extraHeaders = {}) {
  return Response.json(data, { status, headers: { "cache-control": "no-store", "x-content-type-options": "nosniff", ...extraHeaders } });
}
function slugValid(slug) { return /^[a-z0-9][a-z0-9-]{0,46}[a-z0-9]$/.test(slug); }
function cleanText(value, max, required = false) {
  if (value == null || value === "") return required ? undefined : null;
  if (typeof value !== "string") return undefined;
  const v = value.trim();
  if (v.length > max || /[\u0000-\u0008\u000b-\u001f\u007f]/.test(v) || (required && !v)) return undefined;
  return v || (required ? undefined : null);
}
function canManageRestaurant(restaurant) { return restaurant.role === "owner" || restaurant.role === "editor"; }
async function ownedRestaurant(env, userId, slug) {
  return env.DB.prepare(`
    SELECT r.id, r.slug, r.name, r.currency, r.template_key, r.timezone, r.analytics_level, r.cart_enabled, r.plan_key, r.offer_version, r.brand_subtitle, r.brand_accent, r.brand_logo, ru.role
    FROM restaurants r JOIN restaurant_users ru ON ru.restaurant_id = r.id
    WHERE ru.user_id = ?1 AND r.slug = ?2 AND r.is_active = 1 LIMIT 1
  `).bind(userId, slug).first();
}
async function menuVersion(db,id){
  const row=await db.prepare("SELECT version FROM menu_snapshots WHERE restaurant_id=?1").bind(id).first();
  return row?.version??0;
}
function menuGuard(db,id,version){
  return db.prepare("INSERT INTO menu_write_guards(restaurant_id,expected_version,actual_version) VALUES (?1,?2,COALESCE((SELECT version FROM menu_snapshots WHERE restaurant_id=?1),0))").bind(id,version);
}
function releaseGuard(db,id){
  return db.prepare("DELETE FROM menu_write_guards WHERE restaurant_id=?1").bind(id);
}
function revisionConflict(error){return /CHECK constraint failed: menu_revision_conflict/i.test(String(error?.message||error));}
// Optional for existing API clients; the current dashboard supplies a revision
// for every photo mutation. Reject malformed tokens rather than coercing them.
function parseMediaVersion(value){
  if(value===null)return null;
  if(typeof value!=="string"||! /^(0|[1-9][0-9]*)$/.test(value))return undefined;
  const version=Number(value);
  return Number.isSafeInteger(version)?version:undefined;
}
async function readMenu(env, restaurant) {
  // Read the revision and editor data together, so a concurrent publication
  // cannot attach a new revision number to an older draft.
  const [revision,categories,dishes]=await env.DB.batch([
    env.DB.prepare("SELECT version FROM menu_snapshots WHERE restaurant_id=?1").bind(restaurant.id),
    env.DB.prepare("SELECT id, title, group_key, sort_order, is_visible FROM categories WHERE restaurant_id = ?1 ORDER BY sort_order, id").bind(restaurant.id),
    env.DB.prepare("SELECT d.id, d.category_id, d.name, d.price, d.weight, d.description, d.tag, d.sort_order, d.is_available, (SELECT '/media/' || r.slug || '/' || m.id FROM media m WHERE m.restaurant_id = d.restaurant_id AND m.dish_id = d.id ORDER BY m.created_at DESC LIMIT 1) AS image_url FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE d.restaurant_id = ?1 ORDER BY d.sort_order, d.id").bind(restaurant.id)
  ]);
  const byCategory = new Map();
  for (const dish of dishes.results || []) { if (!byCategory.has(dish.category_id)) byCategory.set(dish.category_id, []); byCategory.get(dish.category_id).push(dish); }
  return { version: revision.results?.[0]?.version??0, restaurant: { id: restaurant.slug, name: restaurant.name, currency: restaurant.currency, template_key: restaurant.template_key, plan_key: rowPlan(restaurant)?.plan_key??null, ...(restaurant.offer_version===3?{offer_version:3,dish_limit:rowPlan(restaurant)?.dish_limit}:{}), cart_enabled: restaurant.cart_enabled === 1, analytics_level: analyticsLevel(restaurant.analytics_level), ...(canBrand(restaurant)?{branding:brandingFor(restaurant)}:{}) }, sections: (categories.results || []).map((section) => ({
    id: section.id, title: section.title, group: section.group_key, visible: Boolean(section.is_visible),
    items: (byCategory.get(section.id) || []).map((dish) => [dish.name, dish.price, dish.weight, dish.description, dish.tag, dish.image_url, dish.id, Boolean(dish.is_available)])
  })) };
}
function validateMenu(body) {
  if (!body || !Array.isArray(body.sections) || body.sections.length > 50) return null;
  const seen = new Set();
  const seenDishIds = new Set();
  let total = 0;
  const sections = [];
  for (const [i, section] of body.sections.entries()) {
    if (!section || typeof section !== "object" || typeof section.id !== "string" || !/^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$/.test(section.id) || seen.has(section.id)) return null;
    if (section.visible != null && typeof section.visible !== "boolean") return null;
    seen.add(section.id);
    const title = cleanText(section.title, 80, true);
    if (title === undefined || !Array.isArray(section.items) || !["kitchen", "bar"].includes(section.group || "kitchen")) return null;
    const items = [];
    for (const item of section.items) {
      if (++total > 1000) return null;
      const d = Array.isArray(item) ? { name:item[0], price:item[1], weight:item[2], description:item[3], tag:item[4], id:item[6], available:item[7] } : item;
      if (!d || typeof d !== "object" || typeof d.name !== "string") return null;
      if (d.available != null && typeof d.available !== "boolean") return null;
      const name = cleanText(d.name, 120, true), weight = cleanText(d.weight, 40), description = cleanText(d.description, 500), tag = cleanText(d.tag, 30);
      if ([name, weight, description, tag].includes(undefined)) return null;
      let price = d.price;
      if (typeof price === "number") { if (!Number.isInteger(price) || price < 0 || price > 1000000) return null; }
      else if (price != null && price !== "") { if (typeof price !== "string" || price.length > 40) return null; price = price.trim() || null; }
      else price = null;
            const id = d.id;
      if (id != null && (typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(id) || seenDishIds.has(id))) return null;
      if (id) seenDishIds.add(id);
      items.push({ id: id || null, name, price, weight, description, tag, available: d.available !== false });
    }
    sections.push({ id: section.id, title, group: section.group || "kitchen", visible: section.visible !== false, items });
  }
  return sections;
}

function imageDimensions(bytes, mime) {
  if (mime === "image/png") {
    if (bytes.length < 29 || String.fromCharCode(...bytes.slice(0, 8)) !== "\x89PNG\r\n\x1a\n" ||
        String.fromCharCode(...bytes.slice(12, 16)) !== "IHDR" ||
        bytes[8] !== 0 || bytes[9] !== 0 || bytes[10] !== 0 || bytes[11] !== 13) return null;
    return {
      width: (bytes[16] * 0x1000000) + (bytes[17] << 16) + (bytes[18] << 8) + bytes[19],
      height: (bytes[20] * 0x1000000) + (bytes[21] << 16) + (bytes[22] << 8) + bytes[23]
    };
  }
  if (mime === "image/jpeg") {
    let offset = 2;
    while (offset + 4 <= bytes.length) {
      if (bytes[offset] !== 0xff) return null;
      while (offset < bytes.length && bytes[offset] === 0xff) offset++;
      if (offset >= bytes.length) return null;
      const marker = bytes[offset++];
      if (marker === 0xd9 || marker === 0xda) break;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (offset + 2 > bytes.length) return null;
      const length = (bytes[offset] << 8) | bytes[offset + 1];
      if (length < 2 || offset + length > bytes.length) return null;
      if ([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)) {
        if (length < 7) return null;
        return { height: (bytes[offset + 3] << 8) | bytes[offset + 4], width: (bytes[offset + 5] << 8) | bytes[offset + 6] };
      }
      offset += length;
    }
    return null;
  }
  if (mime === "image/webp") {
    if (bytes.length < 30) return null;
    const chunk = String.fromCharCode(...bytes.slice(12, 16));
    if (chunk === "VP8X") {
      return { width: 1 + bytes[24] + (bytes[25] << 8) + (bytes[26] << 16),
        height: 1 + bytes[27] + (bytes[28] << 8) + (bytes[29] << 16) };
    }
    if (chunk === "VP8L" && bytes[20] === 0x2f) {
      return { width: 1 + bytes[21] + ((bytes[22] & 0x3f) << 8),
        height: 1 + ((bytes[22] >> 6) | (bytes[23] << 2) | ((bytes[24] & 0x0f) << 10)) };
    }
    if (chunk === "VP8 " && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      return { width: (bytes[26] | (bytes[27] << 8)) & 0x3fff,
        height: (bytes[28] | (bytes[29] << 8)) & 0x3fff };
    }
    return null;
  }
  return null;
}

function imageDimensionsValid(dimensions) {
  return Boolean(dimensions && Number.isInteger(dimensions.width) && Number.isInteger(dimensions.height) &&
    dimensions.width > 0 && dimensions.height > 0 && dimensions.width <= 10000 && dimensions.height <= 10000 &&
    dimensions.width * dimensions.height <= 40000000);
}

async function uploadDishPhoto(request, env, restaurant) {
  if (!env.MEDIA) return json({ error: "media_storage_unavailable" }, 503, { "retry-after": "5" });
  const requestSize = Number(request.headers.get("content-length") || 0);
  if (requestSize > 5 * 1024 * 1024 + 65536) return json({ error: "upload_too_large" }, 413);
  let form;
  try {
    const bytes=await readBoundedBytes(request,5*1024*1024+65536);
    form=await new Response(bytes,{headers:{"content-type":request.headers.get("content-type")||""}}).formData();
  }catch(error){return error instanceof BodyTooLarge?json({error:"upload_too_large"},413):json({error:"invalid_form_data"},400);}
  const file = form.get("file"), dishId = form.get("dish_id");
  if (!file || typeof file.arrayBuffer !== "function" || typeof dishId !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(dishId)) return json({ error: "file_and_dish_id_required" }, 422);
  const expectedVersion=parseMediaVersion(form.get("expected_version"));
  if(expectedVersion===undefined)return json({error:"invalid_menu_version"},422);
  if (file.size < 1 || file.size > 5 * 1024 * 1024) return json({ error: "image_must_be_under_5mb" }, 413);
  const version=await menuVersion(env.DB,restaurant.id);
  if(expectedVersion!==null&&expectedVersion!==version)return json({error:"menu_revision_conflict"},409);
  const dish = await env.DB.prepare("SELECT id FROM dishes WHERE restaurant_id = ?1 AND id = ?2").bind(restaurant.id, dishId).first();
  if (!dish) return json({ error: "dish_not_found" }, 404);
  const buffer = await file.arrayBuffer(), bytes = new Uint8Array(buffer);
  let mime = "", ext = "";
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) { mime = "image/png"; ext = "png"; }
  else if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) { mime = "image/jpeg"; ext = "jpg"; }
  else if (bytes.length > 12 && String.fromCharCode(...bytes.slice(0,4)) === "RIFF" && String.fromCharCode(...bytes.slice(8,12)) === "WEBP") { mime = "image/webp"; ext = "webp"; }
  else return json({ error: "unsupported_image_format" }, 415);
  if (!imageDimensionsValid(imageDimensions(bytes, mime))) return json({ error: "invalid_image_dimensions" }, 422);
  const mediaId = crypto.randomUUID().replaceAll("-", "").slice(0, 24);
  const key = restaurant.slug + "/" + mediaId + "." + ext;
  const alt = cleanText(form.get("alt_text") || "", 120) || null;
  try {
    await env.MEDIA.put(key, buffer, { httpMetadata: { contentType: mime, cacheControl: "public, max-age=31536000, immutable" } });
  } catch (error) {
    console.error("owner media upload failed", error && error.message);
    return json({ error: "media_storage_unavailable" }, 503, { "retry-after": "5" });
  }
  try {
    await env.DB.batch([
      menuGuard(env.DB,restaurant.id,version),
      env.DB.prepare("DELETE FROM media WHERE restaurant_id = ?1 AND dish_id = ?2").bind(restaurant.id, dishId),
      env.DB.prepare("INSERT INTO media (id, restaurant_id, dish_id, r2_key, mime_type, byte_size, alt_text) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)").bind(mediaId, restaurant.id, dishId, key, mime, file.size, alt),
      snapshotStatement(env.DB, restaurant.id),
      releaseGuard(env.DB,restaurant.id)
    ]);
  } catch (error) {
    // An ambiguous database failure may actually have committed. Never delete
    // the new object unless the rollback is known or the reference is absent.
    try {
      const referenced=revisionConflict(error)?null:await env.DB.prepare("SELECT r2_key FROM media WHERE restaurant_id=?1 AND r2_key=?2 UNION ALL SELECT r2_key FROM retired_media WHERE restaurant_id=?1 AND r2_key=?2 LIMIT 1").bind(restaurant.id,key).first();
      if(!referenced)await env.MEDIA.delete(key);
    }catch(cleanupError){console.error("owner media rollback verification failed",cleanupError?.message);}
    if(revisionConflict(error))return json({error:"menu_revision_conflict"},409);
    throw error;
  }
  // Retired published objects remain private in R2 for D1 Time Travel recovery.
  // The media deletion trigger records their size and retirement timestamp.
  return json({ ok: true, image_url: "/media/" + restaurant.slug + "/" + mediaId, version:version+1 }, 201);
}

async function handleOwnerRequest(request, env, path) {
  // Cookie-authenticated writes must originate from this exact origin.
  // SameSite=Lax alone is insufficient for sibling subdomains on the same site.
  if (["POST", "PUT", "DELETE"].includes(request.method)) {
    const origin = request.headers.get("origin");
    let sameOrigin = false;
    try { sameOrigin = Boolean(origin) && new URL(origin).origin === new URL(request.url).origin; } catch {}
    if (origin && !sameOrigin) return json({ error: "origin_not_allowed" }, 403);
  }
  if (!env.DB) return json({ error: "database_unavailable" }, 503, { "retry-after": "5" });
  const user = await getSessionUser(request, env);
  if (!user) return json({ error: "unauthorized" }, 401);
  const parts = path.split("/").filter(Boolean).slice(2);
  if (!parts.length && request.method === "GET") {
    const rows = await env.DB.prepare(`
      SELECT r.slug, r.name, r.currency, ru.role
      FROM restaurants r JOIN restaurant_users ru ON ru.restaurant_id = r.id
      WHERE ru.user_id = ?1 AND r.is_active = 1 ORDER BY r.name
    `).bind(user.id).all();
    return json({ restaurants: rows.results || [] });
  }
  const slug = parts[0];
  if (!slugValid(slug)) return json({ error: "not_found" }, 404);
  const restaurant = await ownedRestaurant(env, user.id, slug);
  if (!restaurant) return json({ error: "not_found" }, 404);
  if(restaurant.slug==="cartel"&&["PUT","POST","DELETE"].includes(request.method)&&!(parts[1]==="template"))return json({error:"legacy_menu_locked"},409);
  if (parts.length === 2 && parts[1] === "analytics") {
    if(request.method !== "GET")return json({error:"method_not_allowed"},405,{allow:"GET"});
    if(!canManageRestaurant(restaurant))return json({error:"forbidden"},403);
    const days=Number(new URL(request.url).searchParams.get("days")||7);
    if(![7,30].includes(days))return json({error:"invalid_period"},422);
    return json(await readMenuAnalytics(env,restaurant,days));
  }
  if(parts.length===2&&parts[1]==="branding"){
    if(request.method!=="PUT")return json({error:"method_not_allowed"},405,{allow:"PUT"});
    if(!canManageRestaurant(restaurant)||!canBrand(restaurant))return json({error:"premium_required"},403);
    let body;try{body=JSON.parse(await readBoundedText(request,160*1024));}catch(error){return json({error:error instanceof BodyTooLarge?"payload_too_large":"invalid_json"},error instanceof BodyTooLarge?413:400);}
    const branding=validateBranding(body);if(!branding)return json({error:"invalid_branding"},422);
    const result=await env.DB.prepare("UPDATE restaurants SET brand_subtitle=?1,brand_accent=?2,brand_logo=?3,updated_at=CURRENT_TIMESTAMP WHERE id=?4 AND is_active=1 AND (plan_key='premium' OR (offer_version=3 AND plan_key='business'))").bind(branding.subtitle,branding.accent,branding.logo,restaurant.id).run();
    if(result.meta?.changes!==1)return json({error:"premium_required"},403);
    return json({ok:true,branding});
  }
  if (parts.length === 2 && ["template", "preview"].includes(parts[1])) {
    if (!canManageRestaurant(restaurant)) return json({ error: "forbidden" }, 403);
    // The original Cartel URL uses a separate legacy renderer. Never promise
    // a live template switch there or rebuild its special snapshot.
    if (restaurant.slug === "cartel") return json({ error: "legacy_template_locked" }, 409);
    const allowed = new Set(["luxury", "minimal", "modern", "warm", "cartel"]);
    if (parts[1] === "template" && request.method === "PUT") {
      let body;
      try {
        body=JSON.parse(await readBoundedText(request,1024));
      }catch(error){return error instanceof BodyTooLarge?json({error:"payload_too_large"},413):json({error:"invalid_json"},400);}
      if (!allowed.has(body?.template_key)) return json({ error: "invalid_template" }, 422);
      if(rowPlan(restaurant)?.plan_key==="free"&&body.template_key!=="minimal")return json({error:"template_not_in_plan"},403);
      if (body.template_key !== restaurant.template_key) {
        // Public API reads the live restaurant template. Keep dishes, media,
        // snapshots, slug and QR address unchanged.
        await env.DB.prepare("UPDATE restaurants SET template_key = ?1, updated_at = CURRENT_TIMESTAMP WHERE id = ?2 AND is_active = 1 AND (offer_version<>3 OR plan_key IS NOT NULL OR ?1='minimal')")
          .bind(body.template_key, restaurant.id).run();
        const current=await env.DB.prepare("SELECT template_key FROM restaurants WHERE id=?1").bind(restaurant.id).first();if(current?.template_key!==body.template_key)return json({error:"template_not_in_plan"},403);
      }
      return json({ ok: true, template_key: body.template_key, public_url: "/" + restaurant.slug });
    }
    if (parts[1] === "preview" && request.method === "GET") {
      const template = new URL(request.url).searchParams.get("template");
      if (!allowed.has(template)) return json({ error: "invalid_template" }, 422);
      if(rowPlan(restaurant)?.plan_key==="free"&&template!=="minimal")return json({error:"template_not_in_plan"},403);
      if (!env.ASSETS) return json({ error: "assets_unavailable" }, 503);
      const assetUrl = new URL("/menu", request.url);
      const asset = await env.ASSETS.fetch(new Request(assetUrl));
      if (!asset.ok) return json({ error: "preview_unavailable" }, 503);
      const html = await asset.text();
      const bootstrap = "<script>window.__QR_MENU_SLUG__=" + JSON.stringify(restaurant.slug) +
        ";window.__QR_MENU_PREVIEW_TEMPLATE__=" + JSON.stringify(template) + ";</script>";
      const end = html.toLowerCase().indexOf("</head>");
      if (end < 0) return json({ error: "preview_unavailable" }, 503);
      return new Response(html.slice(0, end) + bootstrap + html.slice(end), {
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" }
      });
    }
    return json({ error: "method_not_allowed" }, 405, { allow: parts[1] === "template" ? "PUT" : "GET" });
  }
  if (parts.length === 2 && parts[1] === "media" && request.method === "POST") {
    if (!canManageRestaurant(restaurant)) return json({ error: "forbidden" }, 403);
    return uploadDishPhoto(request, env, restaurant);
  }
  if (parts.length === 3 && parts[1] === "media" && request.method === "DELETE") {
    if (!canManageRestaurant(restaurant)) return json({ error: "forbidden" }, 403);
    const mediaId = parts[2];
    if (!/^[a-f0-9]{24}$/.test(mediaId)) return json({ error: "not_found" }, 404);
    const expectedVersion=parseMediaVersion(new URL(request.url).searchParams.get("expected_version"));
    if(expectedVersion===undefined)return json({error:"invalid_menu_version"},422);
    const version=await menuVersion(env.DB,restaurant.id);
    if(expectedVersion!==null&&expectedVersion!==version)return json({error:"menu_revision_conflict"},409);
    const media = await env.DB.prepare("SELECT r2_key FROM media WHERE restaurant_id = ?1 AND id = ?2").bind(restaurant.id, mediaId).first();
    if (!media) return json({ error: "not_found" }, 404);
    try{
      await env.DB.batch([
        menuGuard(env.DB,restaurant.id,version),
        env.DB.prepare("DELETE FROM media WHERE restaurant_id = ?1 AND id = ?2").bind(restaurant.id, mediaId),
        snapshotStatement(env.DB, restaurant.id),
        releaseGuard(env.DB,restaurant.id)
      ]);
    }catch(error){if(revisionConflict(error))return json({error:"menu_revision_conflict"},409);throw error;}
    // No physical deletion of a previously published object.
    return json({ ok: true, version:version+1 });
  }
  if ((parts.length === 1 || (parts.length === 2 && parts[1] === "menu")) && request.method === "GET") return json({ menu: await readMenu(env, restaurant) });
  if ((parts.length === 1 || (parts.length === 2 && parts[1] === "menu")) && request.method === "PUT") {
    if (!canManageRestaurant(restaurant)) return json({ error: "forbidden" }, 403);
    let body;
    try {
      body=JSON.parse(await readBoundedText(request,256*1024));
    }catch(error){return error instanceof BodyTooLarge?json({error:"payload_too_large"},413):json({error:"invalid_json"},400);}
    const sections = validateMenu(body);
    if (!sections) return json({ error: "validation_failed" }, 422);
    const limit=rowPlan(restaurant)?.dish_limit;
    if(limit&&sections.reduce((n,s)=>n+s.items.length,0)>limit)return json({error:"dish_limit_exceeded",message:"Лимит блюд тарифа превышен.",limit},409);
    if(Object.hasOwn(body,"expected_version")&&(!Number.isSafeInteger(body.expected_version)||body.expected_version<0))return json({error:"invalid_menu_version"},422);
    const version=await menuVersion(env.DB,restaurant.id);
    if(Object.hasOwn(body,"expected_version")&&body.expected_version!==version)return json({error:"menu_revision_conflict"},409);
    const existing = await env.DB.prepare("SELECT id FROM dishes WHERE restaurant_id = ?1").bind(restaurant.id).all();
    const existingIds = new Set((existing.results || []).map((row) => row.id));
    const retainedIds = new Set(sections.flatMap(section=>section.items.map(item=>item.id)).filter(id=>id&&existingIds.has(id)));
    const statements = [menuGuard(env.DB,restaurant.id,version)];
    for (const id of existingIds) if (!retainedIds.has(id)) {
      statements.push(env.DB.prepare("DELETE FROM media WHERE restaurant_id = ?1 AND dish_id = ?2").bind(restaurant.id, id));
      statements.push(env.DB.prepare("DELETE FROM dishes WHERE restaurant_id = ?1 AND id = ?2").bind(restaurant.id, id));
    }
    sections.forEach((section, i) => {
      statements.push(env.DB.prepare("INSERT INTO categories (id, restaurant_id, title, group_key, sort_order, is_visible) VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT(restaurant_id, id) DO UPDATE SET title = excluded.title, group_key = excluded.group_key, sort_order = excluded.sort_order, is_visible = excluded.is_visible").bind(section.id, restaurant.id, section.title, section.group, i, section.visible ? 1 : 0));
      section.items.forEach((item, j) => {
        const id = item.id && existingIds.has(item.id) ? item.id : "d_" + crypto.randomUUID().replaceAll("-", "").slice(0, 12);
        statements.push(env.DB.prepare("INSERT INTO dishes (id, restaurant_id, category_id, name, price, weight, description, tag, sort_order, is_available) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10) ON CONFLICT(restaurant_id, id) DO UPDATE SET category_id = excluded.category_id, name = excluded.name, price = excluded.price, weight = excluded.weight, description = excluded.description, tag = excluded.tag, sort_order = excluded.sort_order, is_available = excluded.is_available").bind(id, restaurant.id, section.id, item.name, item.price, item.weight, item.description, item.tag, j, item.available ? 1 : 0));
      });
    });
    const existingCategories = await env.DB.prepare("SELECT id FROM categories WHERE restaurant_id = ?1").bind(restaurant.id).all();
    const retainedCategories = new Set(sections.map((section) => section.id));
    for (const row of existingCategories.results || []) if (!retainedCategories.has(row.id)) statements.push(env.DB.prepare("DELETE FROM categories WHERE restaurant_id = ?1 AND id = ?2").bind(restaurant.id, row.id));
    statements.push(snapshotStatement(env.DB, restaurant.id),releaseGuard(env.DB,restaurant.id));
    try{await env.DB.batch(statements);}catch(error){if(revisionConflict(error))return json({error:"menu_revision_conflict"},409);if(/dish_limit_exceeded/.test(String(error?.message||error)))return json({error:"dish_limit_exceeded",message:"Лимит блюд тарифа превышен. Изменения не сохранены."},409);throw error;}
    // Removed media metadata is journaled by the D1 trigger; R2 bytes are retained.
    return json({ ok: true, sections: sections.length, public_url: "/" + slug });
  }
  return json({ error: "not_found" }, 404);
}


function d1ErrorMessage(error) {
  return String(error && error.message || error || "");
}
function isRetryableD1Error(error) {
  return /Network connection lost|Replica disconnected from primary|D1 DB reset because its code was updated|Internal error while starting up D1 DB storage caused object to be reset|Internal error in D1 DB storage caused object to be reset|Cannot resolve D1 DB due to transient issue on remote node|D1 DB is overloaded\. (?:Requests queued for too long|Too many requests queued)|D1 DB is overloaded\. Too many resources consumed within a 10 second window|D1 DB's isolate exceeded its memory limit and was reset|SQLITE_BUSY|SQLITE_LOCKED|database is locked|database is busy|\b7429\b/i.test(d1ErrorMessage(error));
}
function isD1Error(error) {
  return /\bD1_(?:ERROR|EXEC_ERROR|TYPE_ERROR|COLUMN_NOTFOUND|BINDING_ERROR)\b|SQLITE_[A-Z_]+|database is locked|database is busy/i.test(d1ErrorMessage(error));
}

export async function handleOwner(request, env, path) {
  try {
    return await handleOwnerRequest(request, env, path);
  } catch (error) {
    if (isRetryableD1Error(error)) {
      console.error("owner database temporarily unavailable", error && error.message);
      return json({ error: "database_unavailable" }, 503, { "retry-after": "5" });
    }
    if (isD1Error(error)) {
      console.error("owner database operation failed", error && error.message);
      return json({ error: "internal_error" }, 500);
    }
    throw error;
  }
}
