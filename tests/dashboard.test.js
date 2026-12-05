import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

test("owner dashboard inline JavaScript parses successfully", () => {
  const html = readFileSync(new URL("../public/dashboard.html", import.meta.url), "utf8");
  const match = html.match(/<script>([\\s\\S]*?)<\\/script>/i);
  assert.ok(match, "dashboard must contain its application script");
  assert.doesNotThrow(() => new vm.Script(match[1], { filename: "dashboard.html" }));
});

test("owner dashboard warns before losing unsaved menu changes", () => {
  const html = readFileSync(new URL("../public/dashboard.html", import.meta.url), "utf8");
  assert.match(html, /beforeunload/);
  assert.match(html, /Есть несохранённые изменения/);
  assert.match(html, /Переключиться и потерять их/);
});
