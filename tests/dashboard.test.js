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
  assert.ok(html.includes("Есть несохранённые изменения"));
  assert.ok(html.includes("Переключиться и потерять их"));
});
