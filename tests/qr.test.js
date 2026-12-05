import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import QRCode from "qrcode";

const root = new URL("../", import.meta.url);

test("local QR generator builds a valid PNG data URL", async () => {
  const url = "https://dev-qr-menu-platform.botzik.workers.dev/test-rest";
  const dataUrl = await QRCode.toDataURL(url, { errorCorrectionLevel: "M", margin: 2, width: 240 });
  assert.ok(dataUrl.startsWith("data:image/png;base64,"));
  const png = Buffer.from(dataUrl.split(",")[1], "base64");
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.ok(png.length > 500, "QR image should contain encoded image data");
});

test("both restaurant and platform admin pages use the local QR generator", () => {
  for (const file of ["public/dashboard.html", "public/platform-admin.html"]) {
    const html = readFileSync(new URL(file, root), "utf8");
    assert.ok(html.includes('<script src="/qr-code.js"></script>'), file + " should load the local QR bundle");
    assert.ok(html.includes("QRMenuCode.render"), file + " should call the local QR generator");
    assert.ok(!html.includes("api.qrserver.com"), file + " should not call the external QR service");
  }
});

test("built QR bundle is available as a local public asset", () => {
  const path = new URL("public/qr-code.js", root);
  assert.ok(existsSync(path), "run npm run build before tests");
  const bundle = readFileSync(path, "utf8");
  assert.ok(bundle.includes("QRMenuCode"));
  assert.ok(!bundle.includes("api.qrserver.com"));
});
