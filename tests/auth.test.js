import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { handleAuth, hashPassword, verifyPassword } from "../src/auth.js";

if (!globalThis.crypto) globalThis.crypto = webcrypto;

const TOKEN = "existing-session-token";
const SESSION_USER = { id: "user-1", email: "owner@example.com", is_platform_admin: 0 };

function request(body, token = TOKEN) {
  return new Request("https://example.test/api/auth/password", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "https://example.test",
      cookie: "qr_session=" + token
    },
    body: JSON.stringify(body)
  });
}

function database(user, onBatch = () => {}) {
  return {
    prepare(sql) {
      return {
        bind(...values) {
          return {
            async first() {
              if (sql.includes("FROM sessions s JOIN users u")) return SESSION_USER;
              if (sql.includes("SELECT * FROM users WHERE id")) return user;
              return null;
            },
            async run() { return { success: true }; },
            sql,
            values
          };
        }
      };
    },
    async batch(statements) { onBatch(statements); return []; }
  };
}

test("password hashes are salted and verify only the matching password", async () => {
  const passwordData = await hashPassword("A-long-owner-password-123!");
  const user = { ...passwordData };
  assert.equal(passwordData.password_iterations, 100000);
  assert.equal(await verifyPassword("A-long-owner-password-123!", user), true);
  assert.equal(await verifyPassword("A-different-password-123!", user), false);
});

test("password change rejects unauthenticated requests", async () => {
  const db = {
    prepare() {
      return { bind() { return { async first() { return null; } }; } };
    }
  };
  const response = await handleAuth(request({ current_password: "old", new_password: "new-password-123" }), { DB: db }, "/api/auth/password");
  assert.equal(response.status, 401);
});

test("password change requires a strong new password", async () => {
  const passwordData = await hashPassword("Current-owner-password-123!");
  const user = { id: "user-1", is_active: 1, ...passwordData };
  const response = await handleAuth(request({ current_password: "Current-owner-password-123!", new_password: "short" }), { DB: database(user) }, "/api/auth/password");
  assert.equal(response.status, 422);
  assert.equal((await response.json()).error, "password_must_be_12_to_200_characters");
});

test("password change verifies current password and rotates all sessions", async () => {
  const passwordData = await hashPassword("Current-owner-password-123!");
  const user = { id: "user-1", is_active: 1, ...passwordData };
  let statements = [];
  const response = await handleAuth(request({
    current_password: "Current-owner-password-123!",
    new_password: "New-owner-password-456!"
  }), { DB: database(user, (batch) => { statements = batch; }) }, "/api/auth/password");

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
  assert.match(response.headers.get("set-cookie") || "", /^qr_session=.+; Path=\/; HttpOnly; Secure; SameSite=Lax;/);
  assert.equal(statements.length, 3);
  assert.match(statements[0].sql, /^UPDATE users SET password_hash/);
  assert.match(statements[1].sql, /^DELETE FROM sessions WHERE user_id/);
  assert.match(statements[2].sql, /^INSERT INTO sessions/);
  const [newHash, newSalt, iterations] = statements[0].values;
  assert.equal(await verifyPassword("New-owner-password-456!", {
    password_hash: newHash,
    password_salt: newSalt,
    password_iterations: iterations
  }), true);
});

test("password change does not update account when current password is wrong", async () => {
  const passwordData = await hashPassword("Current-owner-password-123!");
  const user = { id: "user-1", is_active: 1, ...passwordData };
  let batchCalled = false;
  const response = await handleAuth(request({
    current_password: "Wrong-current-password-123!",
    new_password: "New-owner-password-456!"
  }), { DB: database(user, () => { batchCalled = true; }) }, "/api/auth/password");

  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "current_password_incorrect");
  assert.equal(batchCalled, false);
});

test("password change rejects cross-origin requests", async () => {
  const passwordData = await hashPassword("Current-owner-password-123!");
  const user = { id: "user-1", is_active: 1, ...passwordData };
  const crossOrigin = new Request("https://example.test/api/auth/password", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "https://attacker.example",
      cookie: "qr_session=" + TOKEN
    },
    body: JSON.stringify({
      current_password: "Current-owner-password-123!",
      new_password: "New-owner-password-456!"
    })
  });
  const response = await handleAuth(crossOrigin, { DB: database(user) }, "/api/auth/password");
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "origin_not_allowed");
});

test("password change rejects requests without an Origin header", async () => {
  const noOrigin = new Request("https://example.test/api/auth/password", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      cookie: "qr_session=" + TOKEN
    },
    body: JSON.stringify({
      current_password: "old-password",
      new_password: "New-owner-password-456!"
    })
  });
  const response = await handleAuth(noOrigin, { DB: database(null) }, "/api/auth/password");
  assert.equal(response.status, 403);
});
