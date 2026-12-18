import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Script } from "node:vm";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

for (const file of ["login.html", "dashboard.html", "menu.html", "platform-admin.html"]) {
  test(file + " inline JavaScript parses", () => {
    const html = readFileSync(join(root, "public", file), "utf8");
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/gi)];
    assert.ok(scripts.length > 0, "page should include its application script");
    for (const script of scripts) new Script(script[1], { filename: file });
  });
}

test("public menu and owner dashboard keep mobile viewport safeguards", () => {
  const menu = readFileSync(join(root, "public", "menu.html"), "utf8");
  const dashboard = readFileSync(join(root, "public", "dashboard.html"), "utf8");

  assert.match(menu, /<meta name="viewport" content="width=device-width,initial-scale=1">/);
  assert.match(menu, /@media\s*\(max-width:\s*560px\)/);
  assert.match(menu, /@media\s*\(max-width:\s*370px\)/);
  assert.match(menu, /overflow-wrap:anywhere/);
  assert.match(dashboard, /<meta name="viewport" content="width=device-width,initial-scale=1">/);
  assert.match(dashboard, /@media\s*\(max-width:\s*640px\)/);
  assert.match(dashboard, /env\(safe-area-inset-bottom\)/);
  assert.match(dashboard, /#editor>button:last-child/);
});

test("mobile UI styles respect reduced-motion preferences", () => {
  for (const file of ["menu.html", "dashboard.html"]) {
    const html = readFileSync(join(root, "public", file), "utf8");
    assert.match(html, /prefers-reduced-motion:\s*reduce/);
  }
});


test("public menu exposes four visual themes on one shared layout", () => {
  const menu = readFileSync(join(root, "public", "menu.html"), "utf8");
  for (const theme of ["luxury", "minimal", "modern", "warm"]) {
    assert.match(menu, new RegExp('data-template="' + theme + '"'));
  }
  assert.match(menu, /data\.restaurant\.template_key/);
  assert.match(menu, /allowedTemplates/);
});

test("public menu themes use one readable token system and preserve dish photography", () => {
  const menu = readFileSync(join(root, "public", "menu.html"), "utf8");
  assert.equal((menu.match(/<style>/g) || []).length, 1, "menu should have one authoritative stylesheet");
  assert.match(menu, /\.dish h3\{[^}]*color:var\(--ink\)/);
  assert.match(menu, /\.desc,\.weight\{color:var\(--muted\);font-size:15px/);
  assert.match(menu, /@media\(max-width:560px\)[\s\S]*?\.desc,\.weight\{font-size:14px/);
  assert.match(menu, /data-theme="dark"\]\[data-template="warm"\][^}]*--head-bg:/);
  assert.match(menu, /photo\.src=item\[5\]/);
});
test("public menu keeps only the compact category navigation above the sections", () => {
  const menu = readFileSync(join(root, "public", "menu.html"), "utf8");
  assert.doesNotMatch(menu, /id="category-overview"/);
  assert.doesNotMatch(menu, /id="category-grid"/);
  assert.match(menu, /<nav id="categories"/);
  assert.match(menu, /link\.href="#section-"\+i/);
  assert.match(menu, /id="back-to-top"/);
  assert.match(menu, /IntersectionObserver/);
});

test("public menu search filters dishes and categories accessibly", () => {
  const menu = readFileSync(join(root, "public", "menu.html"), "utf8");
  assert.match(menu, /id="menu-search-input"/);
  assert.match(menu, /id="menu-search-status"[^>]*aria-live="polite"/);
  assert.ok(menu.includes("card.dataset.searchText=[title,item[0],item[2],item[3],item[4]]"));
  assert.match(menu, /quickLink=nav\.querySelectorAll\("a"\)\[index\]/);
  assert.match(menu, /quickLink\.hidden=Boolean\(query\|\|onlySaved\)&&visible===0/);
  assert.match(menu, /applyMenuSearch/);
  assert.match(menu, /menu-search-empty/);
  assert.match(menu, /menu-search-clear/);
  assert.match(menu, /normalize\("NFD"\)/);
});


test("public menu uses the refreshed premium responsive visual system", () => {
  const menu = readFileSync(join(root, "public", "menu.html"), "utf8");
  assert.match(menu, /Product redesign: premium, image-led restaurant menu/);
  assert.match(menu, /#content>section\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.ok(menu.includes("#content>section{grid-template-columns:1fr;gap:11px}"));
});

test("owner dashboard exposes responsive workspace navigation and compact editor tools", () => {
  const dashboard = readFileSync(join(root, "public", "dashboard.html"), "utf8");
  assert.match(dashboard, /Unified owner workspace/);
  assert.match(dashboard, /grid-template-columns:224px minmax\(0,1fr\)/);
  assert.match(dashboard, /grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  assert.match(dashboard, /restaurant-switch/);
  assert.match(dashboard, /workspace-public/);
  assert.match(dashboard, /editor-tools/);
  assert.match(dashboard, /#status:empty\{display:none\}/);
  assert.match(dashboard, /menuSaving/);
});


test("public menu gives each template distinct typography and compact readable dish cards", () => {
  const menu = readFileSync(join(root, "public", "menu.html"), "utf8");
  assert.match(menu, /data-template="luxury"\]\{--heading:/);
  assert.match(menu, /data-template="minimal"\]\{--heading:/);
  assert.match(menu, /data-template="modern"\]\{--heading:/);
  assert.match(menu, /data-template="warm"\]\{--heading:/);
  assert.match(menu, /\.dish h3\{font-weight:800/);
  assert.match(menu, /\.price\{font-weight:900/);
  assert.match(menu, /data-template="luxury"\]:not\(\[data-theme="dark"\]\)/);
  assert.match(menu, /\.dish-photo\{width:100px;height:104px/);
});

test("Luxury light mode overrides legacy dark-only styling and defaults to light", () => {
  const menu = readFileSync(join(root, "public", "menu.html"), "utf8");
  assert.match(menu, /applyTheme\(savedTheme\|\|"light"\)/);
  const legacyLuxuryRules = menu.indexOf(':root[data-template="luxury"]{--page:#111b1b');
  const luxuryOverrides = menu.indexOf("/* Luxury theme overrides: these must come after legacy template rules. */");
  assert.ok(legacyLuxuryRules >= 0, "legacy Luxury palette should exist");
  assert.ok(luxuryOverrides > legacyLuxuryRules, "final Luxury overrides must follow legacy Luxury palette rules");
  assert.match(menu, /data-template="luxury"\]:not\(\[data-theme="dark"\]\) \.head\{[^}]*background:linear-gradient\(145deg,#fffaf2 0%,#e9dcc5 100%\)/);
  assert.match(menu, /data-template="luxury"\]:not\(\[data-theme="dark"\]\) \.dish\{[^}]*background:#fffaf2/);
  assert.match(menu, /data-theme="dark"\]\[data-template="luxury"\] \.dish\{[^}]*background:#1b2927/);
});


test("public menu uses genuinely compact horizontal dish cards at every breakpoint", () => {
  const menu = readFileSync(join(root, "public", "menu.html"), "utf8");
  assert.match(menu, /grid-template-columns:104px minmax\(0,1fr\)/);
  assert.match(menu, /grid-template-rows:auto auto/);
  assert.match(menu, /grid-row:1\/3/);
  assert.match(menu, /width:104px;height:104px/);
  assert.match(menu, /@media\(max-width:700px\)[\s\S]*?width:88px;height:88px/);
  assert.match(menu, /dish--no-photo/);
  assert.match(menu, /font-weight:900/);
  assert.match(menu, /font-size:14px;line-height:1\.2;font-weight:900/);
});

test("public dish cards align bold dish names and prices while keeping descriptions secondary", () => {
  const menu = readFileSync(join(root, "public", "menu.html"), "utf8");
  assert.match(menu, /dish-title-row/);
  assert.match(menu, /titleRow\.append\(el\("div","price"/);
  assert.match(menu, /dish-title-row h3\{flex:1;min-width:0;margin:0;font-weight:850/);
  assert.match(menu, /dish-title-row \.price\{flex:none;margin:0/);
  assert.match(menu, /dish-info\{grid-column:2;grid-row:1/);
  assert.match(menu, /font-weight:500;line-height:1\.32/);
});

test("owner dashboard supports safe bulk dish photo selection and matching", () => {
  const dashboard = readFileSync(join(root, "public", "dashboard.html"), "utf8");
  assert.match(dashboard, /id="bulk-photo-panel"/);
  assert.match(dashboard, /bulkInput\.multiple=true/);
  assert.match(dashboard, /files\.length>40/);
  assert.match(dashboard, /normalizePhotoName/);
  assert.match(dashboard, /Загрузить выбранные фото/);
  assert.match(dashboard, /new Set\(ids\)\.size!==ids\.length/);
  assert.match(dashboard, /method:"HEAD"/);
  assert.match(dashboard, /bulkInput\.disabled=false/);
});

test("bulk photo uploader can skip files without a dish match", () => {
  const dashboard = readFileSync(join(root, "public", "dashboard.html"), "utf8");
  assert.match(dashboard, /bulkUpload\.disabled=bulkBusy\|\|!bulkRows\.some\(row=>row\.select&&row\.select\.value\)/);
  assert.match(dashboard, /bulkRows\.filter\(row=>row\.select&&row\.select\.value\)/);
});


test("public cart calculator is opt-in, local-only, and styled for all five templates", () => {
  const menu = readFileSync(join(root, "public", "menu.html"), "utf8");
  assert.match(menu, /data\.restaurant\.cart_enabled===true/);
  assert.match(menu, /id="cart-bar"/);
  assert.match(menu, /cart-bar\[hidden\]\{display:none\}/);
  assert.match(menu, /menuStorage\.getItem\(cartKey/);
  assert.match(menu, /menuStorage\.setItem\(cartKey/);
  assert.match(menu, /const menuStorage=previewMode\|\|commercialDemoMode\?\{[^}]+\}:localStorage/);
  assert.match(menu, /:root\[data-template="cartel"\] \.cart-bar/);
  assert.match(menu, /:root\[data-template="luxury"\] \.cart-bar/);
  assert.match(menu, /:root\[data-template="minimal"\] \.cart-bar/);
  assert.match(menu, /:root\[data-template="modern"\] \.cart-bar/);
  assert.match(menu, /:root\[data-template="warm"\] \.cart-bar/);
  assert.doesNotMatch(menu, /Отправить заказ|Оформить заказ|Оплатить заказ/);
});

test("cart controls preserve right-aligned dish prices and are manageable by platform admin", () => {
  const menu = readFileSync(join(root, "public", "menu.html"), "utf8");
  const admin = readFileSync(join(root, "public", "platform-admin.html"), "utf8");
  const addPosition = menu.indexOf("titleRow.append(stepper)");
  const pricePosition = menu.indexOf('titleRow.append(el("div","price"');
  assert.ok(addPosition >= 0 && pricePosition > addPosition, "cart control must appear before the price so the price stays rightmost");
  assert.match(admin, /id="planKey"/);
  assert.match(admin, /id="savePlan"/);
  assert.ok(admin.includes('fetch("/api/admin/restaurants/"+encodeURIComponent(slug)+"/plan"'));
  assert.match(menu, /data-cart-stepper/);
  assert.match(menu, /cart-stepper-minus/);
  assert.match(menu, /cart-stepper-plus/);
  assert.match(menu, /minus\.addEventListener\("click"/);
  assert.match(menu, /plus\.addEventListener\("click"/);
  assert.match(menu, /const plural=\(count\)=>\{const mod100=count%100;/);
  assert.match(menu, /event\.key==="Tab"/);
  assert.match(menu, /event\.shiftKey/);
  assert.match(menu, /plus\.disabled=qty>=99/);
});

test("preview theme demos assign BUSINESS and verify the cart calculator", () => {
  const script = readFileSync(join(root, "scripts", "preview-theme-demos.mjs"), "utf8");
  assert.match(script, /plan_key: "business"/);
  assert.match(script, /cart_enabled !== true/);
  assert.match(script, /Number\.isInteger\(dish\[7\]\)/);
});


test("cart quantity can be changed directly on each dish and floating arrow uses centered SVG", () => {
  const menu = readFileSync(join(root, "public", "menu.html"), "utf8");
  assert.match(menu, /id="back-to-top"[^>]*><svg/);
  assert.match(menu, /#back-to-top svg\{display:block/);
  assert.match(menu, /cart-stepper-btn\{display:grid;[^}]*place-items:center/);
  assert.match(menu, /cart-stepper-minus\[hidden\]/);
  assert.match(menu, /document\.querySelectorAll\("\[data-cart-stepper\]"\)/);
  assert.match(menu, /minus\.hidden=qty===0/);
  assert.match(menu, /plus\.disabled=qty>=99/);
});

test("cart feature flag is disabled by default and only changed through platform admin", () => {
  const migration = readFileSync(join(root, "migrations", "0006_cart_enabled.sql"), "utf8");
  const worker = readFileSync(join(root, "src", "index.js"), "utf8");
  const admin = readFileSync(join(root, "src", "admin.js"), "utf8");
  assert.match(migration, /cart_enabled INTEGER NOT NULL DEFAULT 0/);
  assert.match(worker, /publicMenu\.restaurant\.cart_enabled = row\.cart_enabled === 1/);
  assert.match(admin, /async function setRestaurantCart/);
  assert.match(admin, /parts\[2\] === "cart"/);
});

test("public menu snapshots include stable dish IDs for cart item matching", () => {
  const snapshot = readFileSync(join(root, "src", "snapshot.js"), "utf8");
  assert.match(snapshot, /d\.id, d\.is_available/);
});


test("mobile menu prioritizes dish readability and separates cart controls from price", () => {
  const menu = readFileSync(join(root, "public", "menu.html"), "utf8");
  assert.match(menu, /Mobile-first comfort pass/);
  assert.match(menu, /grid-template-columns:82px minmax\(0,1fr\)/);
  assert.match(menu, /dish-title-row>\.price/);
  assert.match(menu, /cart-stepper\{[\s\S]*?grid-row:2/);
  assert.match(menu, /@media\(max-width:390px\)/);
});
test("mobile owner workspace uses calmer stacked navigation and touch-sized fields", () => {
  const dashboard = readFileSync(join(root, "public", "dashboard.html"), "utf8");
  assert.match(dashboard, /Mobile workspace comfort pass/);
  assert.match(dashboard, /header \.toolbar\{display:grid;grid-template-columns:minmax\(0,1fr\) auto/);
  assert.match(dashboard, /\.section-nav\{[\s\S]*?position:sticky;top:0/);
  assert.match(dashboard, /input,select\{[\s\S]*?font-size:16px/);
  assert.match(dashboard, /#bulk-photo-panel \[style\*="grid-template-columns"\][\s\S]*?grid-template-columns:minmax\(0,1fr\)!important/);
});

test("mobile dish cards keep title, price and cart controls inline in a compact layout", () => {
  const menu = readFileSync(join(root, "public", "menu.html"), "utf8");
  assert.match(menu, /Final mobile dish layout: compact card, title\/price\/cart controls on one line/);
  assert.match(menu, /grid-template-columns:76px minmax\(0,1fr\)/);
  assert.match(menu, /\.dish-title-row h3\{[\s\S]*?font-weight:850/);
  assert.match(menu, /\.dish-title-row>\.price\{[\s\S]*?order:2/);
  assert.match(menu, /\.dish-title-row \.cart-stepper\{[\s\S]*?order:3/);
  assert.match(menu, /cart-stepper-minus/);
  assert.ok(menu.includes("minus.hidden=true"), "minus control starts hidden until a dish is added");
  assert.match(menu, /@media\(max-width:390px\)[\s\S]*?grid-template-columns:68px/);
});

test("commercial route uses canonical asset path and retains Worker frame protection", async () => {
  const {default: worker} = await import("../src/index.js");
  const html = readFileSync(join(root, "public", "platform-info.html"), "utf8");
  const response = await worker.fetch(new Request("https://preview.example/platform/info?demo_run=12345"), {
    ASSETS: {fetch: async req => {
      assert.equal(new URL(req.url).pathname, "/platform-info");
      assert.equal(new URL(req.url).search, "");
      return new Response(html, {headers: {"content-type":"text/html"}});
    }}
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  assert.match(response.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  assert.match(await response.text(), /function buildMini\(/);
});

test("only public demo menu pages may be embedded by this site", async () => {
  const {default: worker} = await import("../src/index.js");
  const env={ASSETS:{fetch:async()=>new Response("<html><head></head><body>Demo</body></html>",{headers:{"content-type":"text/html"}})}};
  for(const theme of ["luxury","minimal","modern","warm","cartel"]){
    const response=await worker.fetch(new Request("https://example.test/platform/embed/"+theme),env);
    assert.equal(response.status,200);
    assert.equal(response.headers.get("x-frame-options"),"SAMEORIGIN");
    assert.match(response.headers.get("content-security-policy"),/frame-ancestors 'self'/);
  }
  for(const path of ["/platform/info","/login","/dashboard","/platform/demo/luxury","/platform/demo/unknown","/api/auth/me"]){
    const response=await worker.fetch(new Request("https://example.test"+path),env);
    assert.equal(response.headers.get("x-frame-options"),"DENY");
    assert.match(response.headers.get("content-security-policy"),/frame-ancestors 'none'/);
  }
});
