import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

test("owner dashboard inline JavaScript parses successfully", () => {
  const html = readFileSync(new URL("../public/dashboard.html", import.meta.url), "utf8");
  const start = html.indexOf("<script>");
  const end = html.lastIndexOf("</script>");
  assert.ok(start >= 0 && end > start, "dashboard must contain its application script");
  const script = html.slice(start + 8, end);
  assert.doesNotThrow(() => new vm.Script(script, { filename: "dashboard.html" }));
});

test("owner dashboard warns before losing unsaved menu changes", () => {
  const html = readFileSync(new URL("../public/dashboard.html", import.meta.url), "utf8");
  assert.ok(html.includes("beforeunload"));
  assert.ok(html.includes("Kaydedilmemiş değişiklikler var"));
  assert.ok(html.includes("Geçiş yapıp değişiklikleri silmek"));
});

test("owner dashboard has separate sections, a sticky theme toggle, and a simplified editor", () => {
  const html = readFileSync(new URL("../public/dashboard.html", import.meta.url), "utf8");
  assert.match(html, /section-nav/);
  assert.match(html, /Menü düzenleyici/);
  assert.match(html, /QR kodu/);
  assert.match(html, /Ayarlar/);
  assert.match(html, /header\{position:sticky/);
  assert.match(html, /id="theme-toggle"/);
  assert.match(html, /category-card/);
  assert.match(html, /el\("details","category-card"\)/);
  assert.match(html, /method:"HEAD"/);
  assert.match(html, /Fotoğraf yüklendi:/);
  assert.match(html, /photoSize\(original.size\)/);
  assert.match(html, /optimizeDishPhoto\(original\)/);
});
