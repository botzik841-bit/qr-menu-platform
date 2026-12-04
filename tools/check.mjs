// Проверяет все меню в public/*/menu.json. Запуск: npm run check
import { readdir, readFile, access } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pub = path.join(root, "public");
let errors = 0, warns = 0, clients = 0;
const exists = (p) => access(p).then(() => true, () => false);

for (const ent of await readdir(pub, { withFileTypes: true })) {
  if (!ent.isDirectory()) continue;
  const slug = ent.name, dir = path.join(pub, slug);
  const err = (m) => { errors++; console.log(`  ОШИБКА: ${m}`); };
  const warn = (m) => { warns++; console.log(`  Внимание: ${m}`); };
  console.log(`${slug}/`);
  clients++;

  if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(slug)) err("адрес папки должен быть из маленьких латинских букв, цифр и дефиса");
  if (!(await exists(path.join(dir, "index.html")))) err("нет файла index.html");

  let data;
  try { data = JSON.parse(await readFile(path.join(dir, "menu.json"), "utf8")); }
  catch (e) { err("menu.json не читается: " + e.message); continue; }

  const R = data.restaurant;
  if (!R || typeof R.name !== "string" || !R.name.trim()) err("в restaurant нет name (название)");
  if (R && R.id && R.id !== slug) warn(`restaurant.id («${R.id}») не совпадает с папкой («${slug}»)`);
  for (const k of ["logo", "cover"]) {
    if (R && R[k] && !(await exists(path.join(dir, R[k])))) err(`в menu.json указан файл ${k}: «${R[k]}», но его нет в папке`);
  }
  if (R && R.hours) for (const [d, v] of Object.entries(R.hours)) {
    if (v !== null && !/^\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}$/.test(v)) err(`часы работы «${d}»: «${v}», нужен формат 11:00-23:00 или null`);
  }

  if (!Array.isArray(data.sections) || !data.sections.length) { err("нет разделов (sections)"); continue; }
  const ids = new Set();
  let dishes = 0;
  for (const s of data.sections) {
    const where = `раздел «${s.title ?? s.id}»`;
    if (!s.id || !/^[A-Za-z0-9_-]+$/.test(s.id)) err(`${where}: id должен быть из латинских букв, цифр, _ и -`);
    else if (ids.has(s.id)) err(`${where}: id «${s.id}» повторяется`);
    ids.add(s.id);
    if (!s.title) err(`${where}: нет title`);
    if (!Array.isArray(s.items) || !s.items.length) { err(`${where}: нет блюд (items)`); continue; }
    s.items.forEach((it, i) => {
      const at = `${where}, позиция ${i + 1}`;
      if (!Array.isArray(it)) { if (!it || typeof it.sub !== "string") err(`${at}: не блюдо и не подраздел {"sub": "..."}`); return; }
      dishes++;
      if (typeof it[0] !== "string" || !it[0].trim()) err(`${at}: нет названия`);
      const p = it[1];
      if (!(p === undefined || p === null || (typeof p === "number" && p >= 0) || typeof p === "string")) err(`${at} («${it[0]}»): цена должна быть числом`);
      if (typeof p === "string" && /^\d+$/.test(p)) warn(`${at} («${it[0]}»): цена записана в кавычках, лучше числом`);
      for (const j of [2, 3, 4]) if (it[j] !== undefined && typeof it[j] !== "string") err(`${at} («${it[0]}»): поле ${j + 1} должно быть текстом`);
    });
  }
  console.log(`  разделов: ${data.sections.length}, блюд: ${dishes}`);
}

console.log(`\nЗаведений: ${clients}. Ошибок: ${errors}. Замечаний: ${warns}.`);
process.exit(errors ? 1 : 0);
