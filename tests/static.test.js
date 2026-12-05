import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Script } from "node:vm";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

for (const file of ["login.html", "dashboard.html", "menu.html", "platform-admin.html"]) {
  test(`${file} inline JavaScript parses`, () => {
    const html = readFileSync(join(root, "public", file), "utf8");
    const scripts = [...html.matchAll(/<script>([\\s\\S]*?)<\\/script>/gi)];
    assert.ok(scripts.length > 0, "page should include its application script");
    for (const script of scripts) new Script(script[1], { filename: file });
  });
}
