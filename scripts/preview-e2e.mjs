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
const publicPage = await request("/" + slug);
if (publicPage.response.url !== base + "/" + slug ||
    !publicPage.raw.includes('window.__QR_MENU_SLUG__="' + slug + '"')) {
  throw new Error("Tenant public page did not preserve its restaurant slug");
}

for (const path of ["/dashboard", "/platform-admin"]) {
  const page = await request(path);
  if (!page.raw.includes('<script src="/qr-code.js"></script>')) throw new Error(path + " does not load the local QR generator");
}
const qrAsset = await request("/qr-code.js");
if (!qrAsset.raw.includes("QRMenuCode")) throw new Error("Local QR generator asset is missing");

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
  publicMenu: "ok",
  tenantUrl: "ok",
  localQrAsset: "ok",
  passwordChange: "ok",
  passwordSessionRotation: "ok",
  newPasswordLogin: "ok",
  logout: "ok",
  restaurantSlug: slug
}));
