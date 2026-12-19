import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

const menuJson = JSON.stringify({
  restaurant: { id: "cartel", name: "Cartel" },
  sections: [{ id: "breakfast", title: "Завтраки", group: "kitchen", items: [] }]
});

function makeEnv({ database = null } = {}) {
  return {
    ASSETS: {
      async fetch(request) {
        const pathname = new URL(request.url).pathname;
        if (pathname === "/favicon.svg") return new Response("<svg/>", { headers: { "content-type": "image/svg+xml" } });
        if (/^\/legal-(privacy|terms|payment|refunds|consent|cookies)$/.test(pathname)) return new Response("<h1>Черновик</h1>", { headers: { "content-type": "text/html" } });
        if (pathname === "/index.html") return new Response("<h1>Cartel</h1>");
        if (pathname === "/demo/index.html") return new Response("<h1>Demo</h1>");
        if (pathname === "/menus/cartel.json") {
          return new Response(menuJson, {
            headers: { "content-type": "application/json; charset=utf-8" }
          });
        }
        return new Response("Not found", { status: 404 });
      }
    },
    ...(database ? { DB: database } : {})
  };
}

function makeDatabase(rows) {
  return {
    prepare() {
      return {
        bind(slug) {
          return {
            async first() {
              return rows[slug] || null;
            }
          };
        }
      };
    }
  };
}

test("health endpoint reports database and media bindings", async () => {
  const database = { prepare() { return { async first() { return { ok: 1 }; } }; } };
  const response = await worker.fetch(
    new Request("https://example.test/api/health"),
    makeEnv({ database })
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ok: true,
    service: "qr-menu-platform",
    version: 2,
    database: "connected",
    media: "unavailable"
  });
});

test("baseline security headers are present on API, static, and error responses", async () => {
  const requests = [
    new Request("https://example.test/api/health"),
    new Request("https://example.test/cartel"),
    new Request("https://example.test/not-a-route")
  ];
  for (const request of requests) {
    const response = await worker.fetch(request, makeEnv());
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.equal(response.headers.get("x-frame-options"), "DENY");
    assert.equal(response.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
    assert.equal(response.headers.get("permissions-policy"), "camera=(), microphone=(), geolocation=()");
    assert.match(response.headers.get("content-security-policy") || "", /default-src 'self'/);
    assert.match(response.headers.get("content-security-policy") || "", /object-src 'none'/);
    assert.match(response.headers.get("content-security-policy") || "", /img-src 'self' data: https:\/\/images\.unsplash\.com/);
    assert.match(response.headers.get("content-security-policy") || "", /frame-ancestors 'none'/);
  }
});

test("Cartel route serves the existing menu template", async () => {
  const response = await worker.fetch(
    new Request("https://example.test/cartel"),
    makeEnv()
  );
  assert.equal(response.status, 200);
  assert.match(await response.text(), /Cartel/);
});

test("public menu API serves the static migration fallback", async () => {
  const response = await worker.fetch(
    new Request("https://example.test/api/public/cartel/menu"),
    makeEnv()
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal((await response.json()).restaurant.name, "Cartel");
});

test("public menu API reads any active slug from D1", async () => {
  const lunaJson = JSON.stringify({
    restaurant: { id: "luna", name: "Luna" },
    sections: []
  });
  const env = makeEnv({
    database: makeDatabase({ luna: { menu_json: lunaJson, template_key: "warm" } })
  });
  const response = await worker.fetch(
    new Request("https://example.test/api/public/luna/menu"),
    env
  );
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.restaurant.name, "Luna");
  assert.equal(payload.restaurant.template_key, "warm");
});

test("unknown restaurant slugs return 404", async () => {
  const response = await worker.fetch(
    new Request("https://example.test/api/public/unknown/menu"),
    makeEnv({ database: makeDatabase({}) })
  );
  assert.equal(response.status, 404);
});

test("unknown page routes return 404 instead of the SPA shell", async () => {
  const response = await worker.fetch(
    new Request("https://example.test/not-a-restaurant"),
    makeEnv()
  );
  assert.equal(response.status, 404);
});

test("demo placeholder remains accessible", async () => {
  const response = await worker.fetch(
    new Request("https://example.test/demo/"),
    makeEnv()
  );
  assert.equal(response.status, 200);
  assert.match(await response.text(), /Demo/);
});

test("unsupported methods return 405", async () => {
  const response = await worker.fetch(
    new Request("https://example.test/api/health", { method: "POST" }),
    makeEnv()
  );
  assert.equal(response.status, 405);
});

test("media route serves an uploaded object and supports HEAD verification", async () => {
  const database = {
    prepare() {
      return {
        bind() {
          return {
            async first() {
              return { r2_key: "luna/0123456789abcdef01234567.jpg", mime_type: "image/jpeg" };
            }
          };
        }
      };
    }
  };
  const env = {
    ...makeEnv({ database }),
    MEDIA: {
      async get(key) {
        assert.equal(key, "luna/0123456789abcdef01234567.jpg");
        return { body: new Response("image-data").body, httpEtag: '"test-etag"' };
      }
    }
  };
  const url = "https://example.test/media/luna/0123456789abcdef01234567";
  const head = await worker.fetch(new Request(url, { method: "HEAD" }), env);
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("content-type"), "image/jpeg");
  assert.equal(await head.text(), "");
  const get = await worker.fetch(new Request(url), env);
  assert.equal(get.status, 200);
  assert.equal(await get.text(), "image-data");
});


test("platform favicon is served as an image", async () => {
  const response = await worker.fetch(new Request("https://example.test/favicon.svg"), makeEnv());
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /image\/svg\+xml/);
  assert.match(await response.text(), /<svg/);
});


test("legal preview routes serve draft documents", async () => {
  for (const slug of ["privacy", "terms", "payment", "refunds", "consent", "cookies"]) {
    const response = await worker.fetch(new Request("https://example.test/legal/"+slug), makeEnv());
    assert.equal(response.status, 200, slug);
    assert.match(await response.text(), /Черновик/);
  }
});
