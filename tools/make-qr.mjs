// Делает QR-код заведения для печати: qr/<адрес>.svg (для типографии) и qr/<адрес>.png
// Запуск: npm run qr -- <адрес> [--base https://ваш-домен.ru]
import { readFile, writeFile, mkdir, access } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import QRCode from "qrcode";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const slug = args.find((a) => !a.startsWith("--"));
const bi = args.indexOf("--base");

function die(m) { console.error("Ошибка: " + m); process.exit(1); }
if (!slug) die("укажите адрес заведения. Пример: npm run qr -- cartel");
try { await access(path.join(root, "public", slug, "menu.json")); } catch { die(`заведения «${slug}» нет в public/`); }

let base = bi >= 0 ? args[bi + 1] : JSON.parse(await readFile(path.join(root, "site.config.json"), "utf8")).baseUrl;
if (!base || !/^https:\/\/[^\s/]+$/.test(base.replace(/\/+$/, ""))) die("адрес сайта должен быть вида https://домен (без пути)");
base = base.replace(/\/+$/, "");

// Слэш в конце нужен, чтобы телефон открывал меню сразу, без лишнего перенаправления
const url = `${base}/${slug}/`;
await mkdir(path.join(root, "qr"), { recursive: true });
const opts = { errorCorrectionLevel: "Q", margin: 4 };
await writeFile(path.join(root, "qr", `${slug}.svg`), await QRCode.toString(url, { ...opts, type: "svg" }));
await QRCode.toFile(path.join(root, "qr", `${slug}.png`), url, { ...opts, width: 1200 });
console.log(`QR для ${url}`);
console.log(`Файлы: qr/${slug}.svg и qr/${slug}.png`);
