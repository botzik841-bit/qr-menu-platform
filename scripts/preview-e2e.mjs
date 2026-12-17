const base = "https://dev-qr-menu-platform.botzik841.workers.dev";
const runId = process.env.GITHUB_RUN_ID;
const adminToken = process.env.PREVIEW_ADMIN_TOKEN;
if (!/^\d+$/.test(runId || "") || typeof adminToken !== "string" || adminToken.length < 32) {
  throw new Error("Preview E2E environment is incomplete");
}
const slug = "e2e-" + runId;
const email = slug + "@example.invalid";
const password = "E2E-" + crypto.randomUUID() + "-" + crypto.randomUUID();

async function request(path, options = {}) {
  const response = await fetch(base + path, { ...options, headers: { "cache-control": "no-store", ...(options.headers || {}) } });
  const raw = await response.text();
  let data;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = raw; }
  if (!response.ok) throw new Error(path + " returned HTTP " + response.status + ": " + JSON.stringify(data));
  return { response, data, raw };
}

const onboard = await request("/api/admin/onboard", {
  method: "POST",
  headers: { authorization: "Bearer " + adminToken, "content-type": "application/json" },
  body: JSON.stringify({
    slug,
    name: "Preview E2E " + runId,
    email,
    password,
    currency: "₺",
    timezone: "Europe/Istanbul"
  })
});
if (onboard.response.status !== 201 || onboard.data.restaurant.slug !== slug || onboard.data.owner.account_existing) {
  throw new Error("Atomic restaurant + owner onboarding returned an unexpected result");
}

const login = await request("/api/auth/login", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ email, password })
});
const cookie = login.response.headers.get("set-cookie")?.split(";")[0];
if (login.response.status !== 200 || !cookie?.startsWith("qr_session=")) {
  throw new Error("New owner could not sign in or session cookie was not issued");
}

const secondLogin = await request("/api/auth/login", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ email, password })
});
const secondCookie = secondLogin.response.headers.get("set-cookie")?.split(";")[0];
if (!secondCookie?.startsWith("qr_session=")) throw new Error("Second owner session was not issued");

const me = await request("/api/auth/me", { headers: { cookie } });
if (me.data.user?.email !== email) throw new Error("Authenticated owner identity did not match");
const owned = await request("/api/owner", { headers: { cookie } });
if (!owned.data.restaurants?.some(item => item.slug === slug)) throw new Error("New restaurant is missing from owner account");

const initial = await request("/api/owner/" + slug, { headers: { cookie } });
if (!Array.isArray(initial.data.menu?.sections)) throw new Error("New owner menu editor did not return editable sections");
const save = await request("/api/owner/" + slug + "/menu", {
  method: "PUT",
  headers: { cookie, "content-type": "application/json" },
  body: JSON.stringify({
    sections: [{
      id: "e2e-menu",
      title: "Тестовое меню",
      group: "kitchen",
      visible: true,
      items: [["Тестовое блюдо", 290, "250 г", "Проверка полного пути публикации", null]]
    }]
  })
});
if (save.data.ok !== true) throw new Error("Owner could not save the menu");

const publicMenu = await request("/api/public/" + slug + "/menu");
const section = publicMenu.data.sections?.find(item => item.id === "e2e-menu");
if (publicMenu.data.restaurant?.name !== "Preview E2E " + runId ||
    section?.items?.[0]?.[0] !== "Тестовое блюдо" ||
    section.items[0][1] !== 290) {
  throw new Error("Saved owner menu was not published correctly to the public API");
}
const ownerMenuAfterSave = await request("/api/owner/" + slug, { headers: { cookie } });
const savedDish = ownerMenuAfterSave.data.menu.sections.find(item => item.id === "e2e-menu")?.items?.[0];
if (!savedDish?.[6]) throw new Error("Saved dish did not return its persistent dish ID");
const pngBytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
const photoForm = new FormData();
photoForm.set("file", new Blob([pngBytes], { type: "image/png" }), "e2e-dish.png");
photoForm.set("dish_id", savedDish[6]);
photoForm.set("alt_text", "E2E test photo");
const photoResponse = await fetch(base + "/api/owner/" + slug + "/media", {
  method: "POST",
  headers: { cookie, "cache-control": "no-store" },
  body: photoForm
});
const photoResult = await photoResponse.json();
if (!photoResponse.ok || photoResponse.status !== 201 || !photoResult.image_url) {
  throw new Error("Dish photo upload failed: HTTP " + photoResponse.status + " " + JSON.stringify(photoResult));
}
const photoHead = await fetch(base + photoResult.image_url, { method: "HEAD", headers: { "cache-control": "no-store" } });
if (!photoHead.ok || photoHead.headers.get("content-type") !== "image/png") {
  throw new Error("Uploaded photo could not be retrieved from R2: HTTP " + photoHead.status);
}
const photoGet = await fetch(base + photoResult.image_url, { headers: { "cache-control": "no-store" } });
if (!photoGet.ok || (await photoGet.arrayBuffer()).byteLength !== pngBytes.byteLength) {
  throw new Error("Uploaded photo body did not match the stored image");
}
const publicMenuWithPhoto = await request("/api/public/" + slug + "/menu");
const latestRevision=(await request("/api/owner/"+slug,{headers:{cookie}})).data.menu;
if(!Number.isSafeInteger(latestRevision.version)||latestRevision.version<=ownerMenuAfterSave.data.menu.version)throw Error("Photo upload did not advance menu revision");
const staleWrite=await fetch(base+"/api/owner/"+slug+"/menu",{method:"PUT",headers:{cookie,"content-type":"application/json"},body:JSON.stringify({expected_version:ownerMenuAfterSave.data.menu.version,sections:[]})});
if(staleWrite.status!==409||(await staleWrite.json()).error!=="menu_revision_conflict")throw Error("Stale draft was not rejected");
const unchangedAfterConflict=(await request("/api/public/"+slug+"/menu")).data;
if(JSON.stringify(unchangedAfterConflict.sections)!==JSON.stringify(publicMenuWithPhoto.data.sections))throw Error("Conflict changed menu or photo");

const publicDishWithPhoto = publicMenuWithPhoto.data.sections.find(item => item.id === "e2e-menu")?.items?.[0];
if (publicDishWithPhoto?.[5] !== photoResult.image_url) {
  throw new Error("Uploaded photo URL was not published in the public menu snapshot");
}
// Template selection must be isolated from content, photos, QR and cart flags.
const oldTemplate=publicMenuWithPhoto.data.restaurant.template_key;
const templatePreview=await request("/api/owner/"+slug+"/preview?template=warm",{headers:{cookie}});
if(!templatePreview.raw.includes('window.__QR_MENU_PREVIEW_TEMPLATE__="warm"'))throw Error("Owner preview did not select Warm");
const afterPreview=await request("/api/public/"+slug+"/menu");
if(afterPreview.data.restaurant.template_key!==oldTemplate)throw Error("Preview published a change");
for(const template_key of ["luxury","minimal","modern","warm","cartel",oldTemplate]){
  const selected=await request("/api/owner/"+slug+"/template",{method:"PUT",headers:{cookie,"content-type":"application/json"},body:JSON.stringify({template_key})});
  if(selected.data.template_key!==template_key||selected.data.public_url!=="/"+slug)throw Error("Template selection changed the menu URL");
  const live=await request("/api/public/"+slug+"/menu");
  if(live.data.restaurant.template_key!==template_key||JSON.stringify(live.data.sections)!==JSON.stringify(publicMenuWithPhoto.data.sections)||live.data.restaurant.cart_enabled!==publicMenuWithPhoto.data.restaurant.cart_enabled)throw Error("Template switch modified published menu content or cart setting");
}
const forbiddenTemplate=await fetch(base+"/api/owner/"+slug+"/template",{method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify({template_key:"warm"})});
if(forbiddenTemplate.status!==401)throw Error("Anonymous template update was not rejected");
const invalidTemplate=await fetch(base+"/api/owner/"+slug+"/template",{method:"PUT",headers:{cookie,"content-type":"application/json"},body:JSON.stringify({template_key:"invalid"})});
if(invalidTemplate.status!==422)throw Error("Invalid template was not rejected");
const crossTenant=await fetch(base+"/api/owner/cartel/template",{method:"PUT",headers:{cookie,"content-type":"application/json"},body:JSON.stringify({template_key:"warm"})});
if(crossTenant.status!==404)throw Error("Cross-tenant template update was not rejected");
// Test aggregate analytics on this disposable tenant only.
const statsPath="/api/owner/"+slug+"/analytics?days=7";
const analyticsPath="/api/public/"+slug+"/analytics";
const setPlan=async plan_key=>request("/api/admin/restaurants/"+slug+"/plan",{method:"PUT",headers:{authorization:"Bearer "+adminToken,"content-type":"application/json"},body:JSON.stringify({plan_key})});
const initialPlan=(await request("/api/admin/restaurants/"+slug+"/plan",{headers:{authorization:"Bearer "+adminToken}})).data;
if(initialPlan.plan_key!=="start"||initialPlan.cart_enabled!==false||initialPlan.analytics_level!=="off")throw Error("New restaurant must start on START");
const forbiddenPlan=await fetch(base+"/api/admin/restaurants/"+slug+"/plan",{method:"PUT",headers:{cookie,"content-type":"application/json"},body:JSON.stringify({plan_key:"premium"})});
if(forbiddenPlan.status!==401)throw Error("Owner could change their plan");
const sendEvent=async(kind,subject_id)=>{
  const event=await fetch(base+analyticsPath,{method:"POST",headers:{origin:base,referer:base+"/"+slug,"content-type":"application/json"},body:JSON.stringify({kind,subject_id})});
  if(event.status!==204)throw Error("Analytics event returned HTTP "+event.status);
};
if((await request(statsPath,{headers:{cookie}})).data.level!=="off")throw Error("Analytics must default to off");
const businessPlan=(await setPlan("business")).data;
if(businessPlan.plan_key!=="business"||businessPlan.cart_enabled!==true||businessPlan.analytics_level!=="basic")throw Error("BUSINESS features incorrect");
await sendEvent("view");await sendEvent("view");await sendEvent("category","e2e-menu");
const basicStats=(await request(statsPath,{headers:{cookie}})).data;
if(basicStats.level!=="basic"||basicStats.total!==2||basicStats.daily.length!==7||basicStats.hourly.length!==24||basicStats.categories!==undefined)throw Error("Basic analytics counters incorrect");
const premiumPlan=(await setPlan("premium")).data;
if(premiumPlan.plan_key!=="premium"||premiumPlan.cart_enabled!==true||premiumPlan.analytics_level!=="advanced")throw Error("PREMIUM features incorrect");
const brandPath="/api/owner/"+slug+"/branding";
const brand={subtitle:"Сезонное меню",accent:"#123456",logo:"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/pN8AAAAASUVORK5CYII="};
const branded=await request(brandPath,{method:"PUT",headers:{cookie,"content-type":"application/json"},body:JSON.stringify(brand)});
if(!branded.data.ok||branded.data.branding.logo!==brand.logo)throw Error("Premium branding save failed");
const liveBrand=(await request("/api/public/"+slug+"/menu")).data.restaurant.branding;
if(liveBrand?.subtitle!==brand.subtitle||liveBrand?.accent!==brand.accent||liveBrand?.logo!==brand.logo)throw Error("Premium branding not public");
await sendEvent("category","e2e-menu");await sendEvent("cart_add",savedDish[6]);await sendEvent("cart_add","not-a-real-dish");
const advancedStats=(await request(statsPath,{headers:{cookie}})).data;
if(advancedStats.level!=="advanced"||advancedStats.total!==2||advancedStats.categories?.[0]?.count!==1||advancedStats.cart_additions?.length!==1||advancedStats.cart_additions[0].count!==1)throw Error("Advanced analytics counters incorrect");
const anonymousStats=await fetch(base+statsPath);if(anonymousStats.status!==401)throw Error("Anonymous analytics read allowed");
const otherStats=await fetch(base+"/api/owner/cartel/analytics?days=7",{headers:{cookie}});if(otherStats.status!==404)throw Error("Cross-tenant analytics read allowed");
const startPlan=(await setPlan("start")).data;
if(startPlan.plan_key!=="start"||startPlan.cart_enabled!==false||startPlan.analytics_level!=="off")throw Error("START downgrade incorrect");
const afterPlans=(await request("/api/public/"+slug+"/menu")).data;
if(afterPlans.restaurant.branding!==undefined)throw Error("START exposed premium branding");
const deniedBrand=await fetch(base+brandPath,{method:"PUT",headers:{cookie,"content-type":"application/json"},body:JSON.stringify(brand)});
if(deniedBrand.status!==403)throw Error("START permitted premium branding writes");
if(JSON.stringify(afterPlans.sections)!==JSON.stringify(publicMenuWithPhoto.data.sections)||afterPlans.restaurant.id!==publicMenuWithPhoto.data.restaurant.id)throw Error("Plan changes modified content or URL");
if((await request(statsPath,{headers:{cookie}})).data.level!=="off")throw Error("Analytics feature did not disable");
// Manual payment confirmations on this disposable tenant only.
const billingPath="/api/admin/restaurants/"+slug+"/billing";
const billingHeaders={authorization:"Bearer "+adminToken,"content-type":"application/json"};
const initialBilling=(await request(billingPath,{headers:billingHeaders})).data;
if(initialBilling.billing_status!=="untracked"||initialBilling.monthly_rub!==490||initialBilling.connection_rub!==4900)throw Error("Initial billing state incorrect");
const connection={id:crypto.randomUUID(),kind:"connection",expected_plan:"start",expected_amount_rub:4900,expected_until:null};
const paid=(await request(billingPath,{method:"POST",headers:billingHeaders,body:JSON.stringify(connection)})).data;
if(paid.billing_status!=="paid"||paid.payments.length!==1||paid.payments[0].amount_rub!==4900)throw Error("Connection receipt incorrect");
const retry=(await request(billingPath,{method:"POST",headers:billingHeaders,body:JSON.stringify(connection)})).data;
if(retry.payments.length!==1||retry.service_until!==paid.service_until)throw Error("Duplicate receipt");
const renewal={id:crypto.randomUUID(),kind:"renewal",expected_plan:"start",expected_amount_rub:490,expected_until:paid.service_until};
const renewed=(await request(billingPath,{method:"POST",headers:billingHeaders,body:JSON.stringify(renewal)})).data;
if(renewed.payments.length!==2||renewed.payments[0].amount_rub!==490||renewed.service_until<=paid.service_until)throw Error("Renewal receipt incorrect");
const registry=(await request("/api/admin/restaurants?q="+encodeURIComponent(slug)+"&status=paid",{headers:billingHeaders})).data;
if(!registry.restaurants.some(row=>row.slug===slug&&row.service_until===renewed.service_until))throw Error("Paid restaurant missing from directory");
const forbiddenBilling=await fetch(base+billingPath,{headers:{cookie}});
if(forbiddenBilling.status!==401)throw Error("Owner can read admin-only payment ledger");
const preservedBillingMenu=(await request("/api/public/"+slug+"/menu")).data;
if(JSON.stringify(preservedBillingMenu.sections)!==JSON.stringify(publicMenuWithPhoto.data.sections))throw Error("Billing changed public menu");
const publicPage = await request("/" + slug);
if (publicPage.response.url !== base + "/" + slug ||
    !publicPage.raw.includes('window.__QR_MENU_SLUG__="' + slug + '"')) {
  throw new Error("Tenant public page did not preserve its restaurant slug");
}

for (const path of ["/dashboard", "/platform-admin"]) {
  const page = await request(path);
  if (!page.raw.includes('<script src="/qr-code.js"></script>')) throw new Error(path + " does not load the local QR generator");
}
const salesPage=await request("/platform/info");
const salesText=salesPage.raw.replace(/<[^>]*>/g," ").replace(/\s+/g," ");
for(const price of ["490 ₽ / мес.","690 ₽ / мес.","990 ₽ / мес.","4 900 ₽ подключение","7 900 ₽ подключение","11 900 ₽ подключение"]){
  if(!salesText.includes(price))throw Error("Commercial preview price missing: "+price);
}
if(!salesPage.raw.includes('meta name="robots" content="noindex,nofollow"'))throw Error("Commercial preview robots protection missing");
const qrAsset = await request("/qr-code.js");
if (!qrAsset.raw.includes("QRMenuCode")) throw new Error("Local QR generator asset is missing");

// Retire the actual published test photo after all preservation assertions.
const retiredPhoto=await request("/api/owner/"+slug+"/media/"+photoResult.image_url.split("/").pop(),{method:"DELETE",headers:{cookie}});
if(!retiredPhoto.data.ok)throw Error("Photo retirement failed");
const retiredResponse=await fetch(base+photoResult.image_url,{headers:{"cache-control":"no-store"}});
if(retiredResponse.status!==404)throw Error("Retired photo remains publicly available");
const afterRetirement=(await request("/api/public/"+slug+"/menu")).data;
if(afterRetirement.sections[0].items[0][5]!==null)throw Error("Retired photo remains in snapshot");
const newPassword = password + "-Rotated";
const passwordChange = await request("/api/auth/password", {
  method: "POST",
  headers: { cookie, "content-type": "application/json" },
  body: JSON.stringify({ current_password: password, new_password: newPassword })
});
const rotatedCookie = passwordChange.response.headers.get("set-cookie")?.split(";")[0];
if (passwordChange.data.ok !== true || !rotatedCookie?.startsWith("qr_session=")) {
  throw new Error("Owner password change did not rotate the current session");
}
const rotatedOwner = await request("/api/owner", { headers: { cookie: rotatedCookie } });
if (!rotatedOwner.data.restaurants?.some(item => item.slug === slug)) {
  throw new Error("Current session was not preserved after password change");
}
for (const staleCookie of [cookie, secondCookie]) {
  const stale = await fetch(base + "/api/auth/me", { headers: { cookie: staleCookie, "cache-control": "no-store" } });
  if (stale.status !== 401) throw new Error("An old owner session remained valid after password change");
}
const newPasswordLogin = await request("/api/auth/login", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ email, password: newPassword })
});
const newPasswordCookie = newPasswordLogin.response.headers.get("set-cookie")?.split(";")[0];
if (!newPasswordCookie?.startsWith("qr_session=")) throw new Error("Owner could not log in with the changed password");

const logout = await request("/api/auth/logout", { method: "POST", headers: { cookie: newPasswordCookie } });
if (!logout.data.ok) throw new Error("Owner logout failed");
const afterLogout = await fetch(base + "/api/auth/me", { headers: { cookie: newPasswordCookie, "cache-control": "no-store" } });
if (afterLogout.status !== 401) throw new Error("Owner session remained valid after logout");

console.log(JSON.stringify({
  onboarding: "ok",
  ownerLogin: "ok",
  ownerDashboardApi: "ok",
  menuSave: "ok",
  menuRevisionConflict: "ok",
  dishPhotoUpload: "ok",
  photoRetrieval: "ok",
  photoRetirement: "ok",
  publicPhotoSnapshot: "ok",
  publicMenu: "ok",
  tenantUrl: "ok",
  ownerTemplateSwitch: "ok",
  ownerTemplatePreview: "ok",
  ownerTemplateIsolation: "ok",
  planTransitions: "ok",
  planIsolation: "ok",
  premiumBranding: "ok",
  manualBilling: "ok",
  billingIdempotency: "ok",
  billingIsolation: "ok",
  analyticsBasic: "ok",
  analyticsAdvanced: "ok",
  analyticsIsolation: "ok",
  localQrAsset: "ok",
  commercialPreview: "ok",
  passwordChange: "ok",
  passwordSessionRotation: "ok",
  newPasswordLogin: "ok",
  logout: "ok",
  restaurantSlug: slug
}));
