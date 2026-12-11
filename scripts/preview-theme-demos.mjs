const base = "https://dev-qr-menu-platform.botzik841.workers.dev";
const runId = process.env.GITHUB_RUN_ID;
const adminToken = process.env.PREVIEW_ADMIN_TOKEN;
if (!runId || !Number.isSafeInteger(Number(runId)) || typeof adminToken !== "string" || adminToken.length < 32) {
  throw new Error("Preview theme demo environment is incomplete");
}
const ownerEmail = "theme-demos-" + runId + "@example.invalid";
const ownerPassword = "ThemeDemo-" + crypto.randomUUID() + "-" + crypto.randomUUID();
const themes = ["luxury", "minimal", "modern", "warm", "cartel"];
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
      slug, name: "Демо — " + ({ luxury: "Luxury", minimal: "Minimal", modern: "Modern", warm: "Warm", cartel: "Cartel" }[theme]),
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
  // Fetch the persisted dish IDs, then attach real image files to R2 through
  // the same owner upload endpoint used by restaurant owners in the dashboard.
  const ownerMenu = await request("/api/owner/" + item.slug + "/menu", { headers: { cookie } });
  const dishRows = ownerMenu.data.menu?.sections?.flatMap(section => section.items || []) || [];
  if (dishRows.length !== 6 || dishRows.some(dish => !dish[6])) {
    throw new Error("Could not resolve all demo dish IDs for " + item.slug);
  }
  const samplePhotos = [
    "https://images.unsplash.com/photo-1792736945306-ad15bd4cc438?auto=format&fit=crop&w=720&h=720&q=82",
    "https://images.unsplash.com/photo-1760023570385-ee484f7076b3?auto=format&fit=crop&w=720&h=720&q=82",
    "https://images.unsplash.com/photo-1473093295043-cdd812d0e601?auto=format&fit=crop&w=720&h=720&q=82",
    "https://images.unsplash.com/photo-1467003909585-2f8a72700288?auto=format&fit=crop&w=720&h=720&q=82",
    "https://images.unsplash.com/photo-1513558161293-cdaf765ed2fd?auto=format&fit=crop&w=720&h=720&q=82",
    "https://images.unsplash.com/photo-1570968915860-54d5c301fa9f?auto=format&fit=crop&w=720&h=720&q=82"
  ];
  for (let index = 0; index < dishRows.length; index++) {
    const imageResponse = await fetch(samplePhotos[index]);
    if (!imageResponse.ok) throw new Error("Could not download sample dish photo " + index + " (HTTP " + imageResponse.status + ")");
    const imageBlob = await imageResponse.blob();
    const form = new FormData();
    form.append("dish_id", dishRows[index][6]);
    form.append("alt_text", dishRows[index][0] + " — демонстрационное фото");
    form.append("file", imageBlob, "demo-dish-" + (index + 1) + ".jpg");
    await request("/api/owner/" + item.slug + "/media", { method: "POST", headers: { cookie }, body: form });
  }
  await request("/api/admin/restaurants/" + item.slug + "/cart", {
    method: "PUT",
    headers: { authorization: "Bearer " + adminToken, "content-type": "application/json" },
    body: JSON.stringify({ enabled: true })
  });
  const published = await request("/api/public/" + item.slug + "/menu");
  if (published.data.restaurant?.template_key !== item.theme) {
    throw new Error("Published theme mismatch for " + item.slug + ": " + JSON.stringify(published.data.restaurant));
  }
  if (published.data.restaurant?.cart_enabled !== true) {
    throw new Error("Cart calculator was not enabled for " + item.slug);
  }
  const publicDishes = (published.data.sections || []).flatMap(section => section.items || []);
  if (publicDishes.length !== 6) throw new Error("Demo menu content was not published for " + item.slug + "; dishes=" + publicDishes.length);
  if (publicDishes.some(dish => typeof dish[6] !== "string" || !Number.isInteger(dish[7]))) {
    throw new Error("Stable cart dish metadata is missing for " + item.slug);
  }
  if (publicDishes.some(dish => typeof dish[5] !== "string" || !dish[5].startsWith("/media/"))) {
    throw new Error("Not all six demo dish photos were stored and published for " + item.slug);
  }
}
console.log(JSON.stringify({ result: "ok", runId, ownerEmail, demos: created, sameMenuForAll: true }));
