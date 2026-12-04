import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

class FakeD1 {
  constructor() {
    this.batchStatements = [];
    this.failHealthCheck = false;
    this.failBatch = null;
    this.menuResult = null;
  }

  prepare(sql) {
    const db = this;
    return {
      sql,
      values: [],
      bind(...values) {
        this.values = values;
        return this;
      },
      async first() {
        if (sql.includes("SELECT 1 AS ok")) {
          if (db.failHealthCheck) throw new Error("D1 unavailable");
          return { ok: 1 };
        }
        if (sql.includes("SELECT ms.menu_json")) return db.menuResult;
        return null;
      }
    };
  }

  async batch(statements) {
    if (this.failBatch) throw this.failBatch;
    this.batchStatements = statements;
    return [];
  }
}

function request(path, { method = "GET", body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (token) headers.authorization = `Bearer ${token}`;
  return new Request(`https://example.test${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

test("health reports a connected D1 database", async () => {
  const response = await worker.fetch(request("/api/health"), { DB: new FakeD1() });
  const payload = await response.json();

  assert.equal(response.status, 200);
  assert.equal(payload.ok, true);
  assert.equal(payload.database, "connected");
});

test("health reports a D1 connection failure", async () => {
  const db = new FakeD1();
  db.failHealthCheck = true;

  const response = await worker.fetch(request("/api/health"), { DB: db });
  const payload = await response.json();

  assert.equal(response.status, 503);
  assert.equal(payload.ok, false);
  assert.equal(payload.database, "error");
});

test("admin API rejects requests without the admin key", async () => {
  const response = await worker.fetch(
    request("/api/admin/restaurants", {
      method: "POST",
      body: { name: "Test Cafe", slug: "test-cafe" }
    }),
    { DB: new FakeD1(), ADMIN_API_KEY: "test-secret" }
  );

  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: "unauthorized" });
});

test("restaurant creation stores Istanbul as the default timezone", async () => {
  const db = new FakeD1();
  const response = await worker.fetch(
    request("/api/admin/restaurants", {
      method: "POST",
      token: "test-secret",
      body: { name: "Test Cafe", slug: "test-cafe" }
    }),
    { DB: db, ADMIN_API_KEY: "test-secret" }
  );
  const payload = await response.json();

  assert.equal(response.status, 201);
  assert.equal(payload.ok, true);
  assert.equal(payload.restaurant.timezone, "Europe/Istanbul");
  assert.equal(db.batchStatements.length, 2);
  assert.match(db.batchStatements[0].sql, /currency, timezone/);
  assert.equal(db.batchStatements[0].values[4], "Europe/Istanbul");
});

test("restaurant creation rejects an invalid timezone without writing", async () => {
  const db = new FakeD1();
  const response = await worker.fetch(
    request("/api/admin/restaurants", {
      method: "POST",
      token: "test-secret",
      body: { name: "Test Cafe", slug: "test-cafe", timezone: "Not/A_Timezone" }
    }),
    { DB: db, ADMIN_API_KEY: "test-secret" }
  );

  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "invalid_timezone" });
  assert.equal(db.batchStatements.length, 0);
});

test("restaurant creation reports an existing slug", async () => {
  const db = new FakeD1();
  db.failBatch = new Error("UNIQUE constraint failed: restaurants.slug");

  const response = await worker.fetch(
    request("/api/admin/restaurants", {
      method: "POST",
      token: "test-secret",
      body: { name: "Test Cafe", slug: "test-cafe" }
    }),
    { DB: db, ADMIN_API_KEY: "test-secret" }
  );

  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), { error: "slug_already_exists" });
});

test("CARTEL menu falls back to the existing static JSON while D1 has no restaurant", async () => {
  const menu = { restaurant: { id: "cartel", name: "CARTEL" }, sections: [] };
  const response = await worker.fetch(
    request("/api/public/cartel/menu"),
    {
      DB: new FakeD1(),
      ASSETS: {
        fetch: async () => new Response(JSON.stringify(menu), {
          status: 200,
          headers: { "content-type": "application/json" }
        })
      }
    }
  );

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), menu);
});

test("unknown restaurants still return 404 when D1 has no matching row", async () => {
  const response = await worker.fetch(
    request("/api/public/unknown-restaurant/menu"),
    { DB: new FakeD1() }
  );

  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "not_found" });
});
