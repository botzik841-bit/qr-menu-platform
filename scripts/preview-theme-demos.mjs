const base = "https://dev-qr-menu-platform.botzik841.workers.dev";
const runId = process.env.GITHUB_RUN_ID;
const adminToken = process.env.PREVIEW_ADMIN_TOKEN;
if (!runId || !Number.isSafeInteger(Number(runId)) || typeof adminToken !== "string" || adminToken.length < 32) {
  throw new Error("Preview theme demo environment is incomplete");
}
const ownerEmail = "theme-demos-" + runId + "@example.invalid";
const ownerPassword = "ThemeDemo-" + crypto.randomUUID() + "-" + crypto.randomUUID();
const themes = ["luxury", "minimal", "modern", "warm"];
const menu = {
  sections: [
    { id: "starters", title: "Закуски", group: "kitchen", visible: true, items: [
      ["Брускетта с томатами", 390, "180 г", "Хрустящий хлеб, спелые томаты, базилик и оливковое масло", "Популярное"],
      ["Буррата", 650, "220 г", "Нежная буррата, томаты черри и соус песто", "Новинка"]
    ]},
    { id: "main-dishes", title: "Основные блюда", group: "kitchen", visible: true, items: [
      ["Паста с грибами", 790, "320 г", "Сливочный соус, шампиньоны, пармезан и свежая зелень", ""],
      ["Стейк из лосося", 1190, "280 г", "Лосось на гриле с сезонными овощами", "Популярное"]
    ]},
    { id: "drinks", title: "Напитки", group: "bar", visible: true, items: [
      ["Домашний лимонад", 290, "400 мл", "Лимон, мята и лёгкая цитрусовая сладость", ""],
      ["Капучино", 240, "250 мл", "Эспрессо и молоко с нежной пеной", ""]
    ]}
  ]
};
async function request(path, options = {}) {
  const response = await fetch(base + path, { ...options, headers: { "cache-control": "no-store", ...(options.headers || {}) } });
  const raw = await response.text();
  let data;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = raw; }
  if (!response.ok) throw new Error(path + " returned HTTP " + response.status + ": " + JSON.stringify(data));
  return { response, data };
}
const created = [];
for (const theme of themes) {
  const slug = "preview-" + theme + "-" + runId;
  const onboard = await request("/api/admin/onboard", {
    method: "POST",
    headers: { authorization: "Bearer " + adminToken, "content-type": "application/json" },
    body: JSON.stringify({
      slug, name: "Демо — " + ({ luxury: "Luxury", minimal: "Minimal", modern: "Modern", warm: "Warm" }[theme]),
      email: ownerEmail, password: ownerPassword, currency: "₽", timezone: "Europe/Moscow", template_key: theme
    })
  });
  if (onboard.response.status !== 201 || onboard.data.restaurant?.template_key !== theme) {
    throw new Error("Could not create " + theme + " demo restaurant: " + JSON.stringify(onboard.data));
  }
  created.push({ slug, theme, url: base + "/" + slug });
}
const login = await request("/api/auth/login", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ email: ownerEmail, password: ownerPassword })
});
const cookie = login.response.headers.get("set-cookie")?.split(";")[0];
if (!cookie?.startsWith("qr_session=")) throw new Error("Theme demo owner login failed");
for (const item of created) {
  await request("/api/owner/" + item.slug + "/menu", {
    method: "PUT",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify(menu)
  });
  const published = await request("/api/public/" + item.slug + "/menu");
  if (published.data.restaurant?.template_key !== item.theme) {
    throw new Error("Published theme mismatch for " + item.slug + ": " + JSON.stringify(published.data.restaurant));
  }
  const count = (published.data.sections || []).reduce((n, section) => n + (section.items?.length || 0), 0);
  if (count !== 6) throw new Error("Demo menu content was not published for " + item.slug + "; dishes=" + count);
}
console.log(JSON.stringify({ result: "ok", runId, ownerEmail, demos: created, sameMenuForAll: true }));
