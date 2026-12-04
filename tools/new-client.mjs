// Создаёт новое заведение: копирует шаблон в public/<адрес>/
// Запуск: npm run new -- <адрес> "<Название заведения>"
import { cp, readFile, writeFile, access } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [slug, ...nameParts] = process.argv.slice(2);
const name = nameParts.join(" ").trim();
const RESERVED = ["index", "404", "cdn-cgi", "templates", "tools", "qr", "assets"];

function die(msg) { console.error("Ошибка: " + msg); process.exit(1); }

if (!slug || !name) die('укажите адрес и название. Пример: npm run new -- sakura "Суши-бар Сакура"');
if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(slug)) die("адрес — только маленькие латинские буквы, цифры и дефис (2–41 символ), например: sakura");
if (RESERVED.includes(slug)) die(`адрес «${slug}» зарезервирован, выберите другой`);

const dest = path.join(root, "public", slug);
try { await access(dest); die(`папка public/${slug} уже существует, ничего не изменено`); } catch (e) { if (e.code !== "ENOENT") throw e; }

await cp(path.join(root, "templates", "restaurant"), dest, { recursive: true });

const file = path.join(dest, "menu.json");
const data = JSON.parse(await readFile(file, "utf8"));
data.restaurant.id = slug;
data.restaurant.name = name;
// Картинок пока нет: убираем ссылки на них, чтобы не было пустых мест. Положите logo.png / cover.jpg и верните строки.
delete data.restaurant.logo;
delete data.restaurant.cover;
await writeFile(file, JSON.stringify(data, null, 2) + "\n");

console.log(`Готово: public/${slug}/`);
console.log("Дальше:");
console.log(`  1. Откройте public/${slug}/menu.json и впишите данные заведения, цвета и блюда`);
console.log(`  2. Положите logo.png и cover.jpg в ту же папку и добавьте в menu.json строки "logo": "logo.png", "cover": "cover.jpg"`);
console.log("  3. npm run check — проверка меню на ошибки");
console.log(`  4. npm run qr -- ${slug} — QR-код для печати`);
