import { BodyTooLarge, readBoundedText } from "./request-body.js";
const SESSION_DAYS = 7;
const PASSWORD_ITERATIONS = 100000; // Cloudflare Workers rejects PBKDF2 iteration counts above 100,000.
const encoder = new TextEncoder();

function hex(bytes) {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function fromHex(value) {
  if (!/^(?:[0-9a-f]{2})+$/i.test(value)) return new Uint8Array();
  return new Uint8Array(value.match(/.{2}/g).map((x) => parseInt(x, 16)));
}
async function digest(value) {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value))));
}
async function derive(password, salt, iterations = PASSWORD_ITERATIONS) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: fromHex(salt), iterations }, key, 256);
  return hex(new Uint8Array(bits));
}
export async function hashPassword(password) {
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  return { password_hash: await derive(password, salt), password_salt: salt, password_iterations: PASSWORD_ITERATIONS };
}
export async function verifyPassword(password, user) {
  const actual = await derive(password, user.password_salt, user.password_iterations);
  const a = fromHex(actual), b = fromHex(user.password_hash);
  if (a.length !== b.length || !a.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}
function cookieToken(request) {
  const raw = request.headers.get("cookie") || "";
  const item = raw.split(";").map((x) => x.trim()).find((x) => x.startsWith("qr_session="));
  if (!item) return "";
  try { return decodeURIComponent(item.slice("qr_session=".length)); } catch { return ""; }
}
export function sessionCookie(token, maxAge = SESSION_DAYS * 86400) {
  return `qr_session=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}
export async function getSessionUser(request, env) {
  const token = cookieToken(request);
  if (!token || !env.DB) return null;
  const tokenHash = await digest(token);
  const row = await env.DB.prepare(`
    SELECT u.id, u.email, u.is_platform_admin
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?1 AND julianday(s.expires_at) > julianday('now') AND u.is_active = 1
    LIMIT 1
  `).bind(tokenHash).first();
  return row || null;
}
const LOGIN_WINDOW_MINUTES = 15;
const LOGIN_PAIR_LIMIT = 5;
const LOGIN_IP_LIMIT = 30;

async function rateKey(value) {
  return digest(value);
}

async function checkLoginRateLimit(env, email, request) {
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  const pairKey = await rateKey("login-pair:" + ip + ":" + email);
  const ipKey = await rateKey("login-ip:" + ip);
  // Retain only recent buckets so random email/IP combinations cannot grow this table forever.
  await env.DB.prepare(`
    DELETE FROM login_rate_limits
    WHERE window_started_at <= datetime('now', '-1 day')
      AND (blocked_until IS NULL OR blocked_until <= CURRENT_TIMESTAMP)
  `).run();
  const upsert = (key, limit) => env.DB.prepare(`
    INSERT INTO login_rate_limits (bucket_key, attempts, window_started_at, blocked_until)
    VALUES (?1, 1, CURRENT_TIMESTAMP, NULL)
    ON CONFLICT(bucket_key) DO UPDATE SET
      attempts = CASE
        WHEN window_started_at <= datetime('now', '-${LOGIN_WINDOW_MINUTES} minutes') THEN 1
        ELSE attempts + 1
      END,
      window_started_at = CASE
        WHEN window_started_at <= datetime('now', '-${LOGIN_WINDOW_MINUTES} minutes') THEN CURRENT_TIMESTAMP
        ELSE window_started_at
      END,
      blocked_until = CASE
        WHEN window_started_at <= datetime('now', '-${LOGIN_WINDOW_MINUTES} minutes') THEN NULL
        WHEN attempts >= ${limit} THEN datetime('now', '+${LOGIN_WINDOW_MINUTES} minutes')
        ELSE blocked_until
      END
  `).bind(key);
  await env.DB.batch([upsert(pairKey, LOGIN_PAIR_LIMIT), upsert(ipKey, LOGIN_IP_LIMIT)]);
  const rows = await env.DB.prepare(`
    SELECT blocked_until FROM login_rate_limits
    WHERE bucket_key IN (?1, ?2) AND blocked_until > CURRENT_TIMESTAMP
    ORDER BY blocked_until DESC LIMIT 1
  `).bind(pairKey, ipKey).all();
  return rows.results?.[0]?.blocked_until || null;
}

const PASSWORD_CHANGE_LIMIT = 5;

async function passwordChangeRateKey(userId, request) {
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  return rateKey("password-change:" + userId + ":" + ip);
}

async function isPasswordChangeBlocked(env, key) {
  const row = await env.DB.prepare(`
    SELECT blocked_until FROM login_rate_limits
    WHERE bucket_key = ?1 AND blocked_until > CURRENT_TIMESTAMP
    LIMIT 1
  `).bind(key).first();
  return Boolean(row?.blocked_until);
}

async function recordPasswordChangeFailure(env, key) {
  // Keep password-change buckets bounded just like login buckets.
  await env.DB.prepare(`
    DELETE FROM login_rate_limits
    WHERE bucket_key <> ?1
      AND window_started_at <= datetime('now', '-1 day')
      AND (blocked_until IS NULL OR blocked_until <= CURRENT_TIMESTAMP)
  `).bind(key).run();
  await env.DB.prepare(`
    INSERT INTO login_rate_limits (bucket_key, attempts, window_started_at, blocked_until)
    VALUES (?1, 1, CURRENT_TIMESTAMP, NULL)
    ON CONFLICT(bucket_key) DO UPDATE SET
      attempts = CASE
        WHEN window_started_at <= datetime('now', '-${LOGIN_WINDOW_MINUTES} minutes') THEN 1
        ELSE attempts + 1
      END,
      window_started_at = CASE
        WHEN window_started_at <= datetime('now', '-${LOGIN_WINDOW_MINUTES} minutes') THEN CURRENT_TIMESTAMP
        ELSE window_started_at
      END,
      blocked_until = CASE
        WHEN window_started_at <= datetime('now', '-${LOGIN_WINDOW_MINUTES} minutes') THEN NULL
        WHEN attempts >= ${PASSWORD_CHANGE_LIMIT - 1} THEN datetime('now', '+${LOGIN_WINDOW_MINUTES} minutes')
        ELSE blocked_until
      END
  `).bind(key).run();
}

async function clearPasswordChangeFailures(env, key) {
  await env.DB.prepare("DELETE FROM login_rate_limits WHERE bucket_key = ?1").bind(key).run();
}

async function clearLoginRateLimit(env, email, request) {
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  const pairKey = await rateKey("login-pair:" + ip + ":" + email);
  // A successful login proves ownership of this account, not of other
  // accounts sharing the IP. Keep the aggregate IP attempt budget intact.
  await env.DB.prepare("DELETE FROM login_rate_limits WHERE bucket_key = ?1").bind(pairKey).run();
}

async function handleAuthRequest(request, env, path) {
  if (!env.DB) return Response.json({ error: "database_unavailable" }, { status: 503 });
  if(request.method==="POST"){
    const origin=request.headers.get("origin");
    if(origin&&origin!==new URL(request.url).origin)return Response.json({error:"origin_not_allowed"},{status:403,headers:{"cache-control":"no-store"}});
  }
  if (path === "/api/auth/login" && request.method === "POST") {
    const requestSize = Number(request.headers.get("content-length") || 0);
    if (requestSize > 8192) return Response.json({ error: "payload_too_large" }, { status: 413 });
    let body;
    try {
      body=JSON.parse(await readBoundedText(request,8192));
    }catch(error){return Response.json({error:error instanceof BodyTooLarge?"payload_too_large":"invalid_json"},{status:error instanceof BodyTooLarge?413:400});}
    if (!body || typeof body !== "object" || Array.isArray(body)) return Response.json({ error: "invalid_credentials" }, { status: 401, headers: { "cache-control": "no-store" } });
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 1 || password.length > 200) {
      return Response.json({ error: "invalid_credentials" }, { status: 401 });
    }
    const blockedUntil = await checkLoginRateLimit(env, email, request);
    if (blockedUntil) {
      return Response.json({ error: "too_many_attempts" }, {
        status: 429,
        headers: { "retry-after": String(LOGIN_WINDOW_MINUTES * 60), "cache-control": "no-store" }
      });
    }
    const user = await env.DB.prepare("SELECT * FROM users WHERE email = ?1 AND is_active = 1 LIMIT 1").bind(email).first();
    if (!user || !(await verifyPassword(password, user))) {
      return Response.json({ error: "invalid_credentials" }, { status: 401, headers: { "cache-control": "no-store" } });
    }
    const membership = await env.DB.prepare("SELECT 1 AS ok FROM restaurant_users WHERE user_id = ?1 LIMIT 1").bind(user.id).first();
    if (!membership && !user.is_platform_admin) return Response.json({ error: "invalid_credentials" }, { status: 401 });
    await clearLoginRateLimit(env, email, request);
    const token = hex(crypto.getRandomValues(new Uint8Array(32)));
    const expires = new Date(Date.now() + SESSION_DAYS * 86400000).toISOString();
    const results = await env.DB.batch([
      env.DB.prepare("DELETE FROM sessions WHERE user_id=?1 AND (julianday(expires_at) IS NULL OR julianday(expires_at)<=julianday('now'))").bind(user.id),
      // Re-check the verified credentials at insertion, inside the transaction.
      // A concurrent password change or deactivation must not mint a session.
      env.DB.prepare(`INSERT INTO sessions (token_hash, user_id, expires_at)
        SELECT ?1, id, ?3 FROM users
        WHERE id=?2 AND is_active=1 AND password_hash=?4 AND password_salt=?5
          AND password_iterations=?6 AND (is_platform_admin=1 OR EXISTS
            (SELECT 1 FROM restaurant_users WHERE user_id=users.id))`)
        .bind(await digest(token), user.id, expires, user.password_hash, user.password_salt, user.password_iterations)
    ]);
    if (results[1]?.meta?.changes !== 1) return Response.json({ error: "invalid_credentials" }, { status: 401 });
    return Response.json({ ok: true, email: user.email }, { headers: { "set-cookie": sessionCookie(token) } });
  }
  if (path === "/api/auth/password" && request.method === "POST") {
    const origin = request.headers.get("origin");
    let sameOrigin = false;
    try { sameOrigin = Boolean(origin) && new URL(origin).origin === new URL(request.url).origin; } catch {}
    if (origin && !sameOrigin) return Response.json({ error: "origin_not_allowed" }, { status: 403, headers: { "cache-control": "no-store" } });
    const token = cookieToken(request);
    const sessionUser = await getSessionUser(request, env);
    if (!sessionUser || !token) return Response.json({ error: "unauthorized" }, { status: 401, headers: { "cache-control": "no-store" } });
    const requestSize = Number(request.headers.get("content-length") || 0);
    if (requestSize > 8192) return Response.json({ error: "payload_too_large" }, { status: 413 });
    let body;
    try {
      body=JSON.parse(await readBoundedText(request,8192));
    }catch(error){return Response.json({error:error instanceof BodyTooLarge?"payload_too_large":"invalid_json"},{status:error instanceof BodyTooLarge?413:400});}
    if (!body || typeof body !== "object" || Array.isArray(body)) return Response.json({ error: "validation_failed" }, { status: 422 });
    const currentPassword = typeof body.current_password === "string" ? body.current_password : "";
    const newPassword = typeof body.new_password === "string" ? body.new_password : "";
    if (currentPassword.length < 1 || currentPassword.length > 200) return Response.json({ error: "current_password_required" }, { status: 422 });
    if (newPassword.length < 12 || newPassword.length > 200) return Response.json({ error: "password_must_be_12_to_200_characters" }, { status: 422 });
    if (currentPassword === newPassword) return Response.json({ error: "new_password_must_be_different" }, { status: 422 });
    const passwordRateKey = await passwordChangeRateKey(sessionUser.id, request);
    if (await isPasswordChangeBlocked(env, passwordRateKey)) {
      return Response.json({ error: "too_many_attempts" }, {
        status: 429,
        headers: { "retry-after": String(LOGIN_WINDOW_MINUTES * 60), "cache-control": "no-store" }
      });
    }
    const account = await env.DB.prepare("SELECT * FROM users WHERE id = ?1 AND is_active = 1 LIMIT 1").bind(sessionUser.id).first();
    if (!account || !(await verifyPassword(currentPassword, account))) {
      await recordPasswordChangeFailure(env, passwordRateKey);
      return Response.json({ error: "current_password_incorrect" }, { status: 403, headers: { "cache-control": "no-store" } });
    }
    await clearPasswordChangeFailures(env, passwordRateKey);
    const passwordData = await hashPassword(newPassword);
    const newToken = hex(crypto.getRandomValues(new Uint8Array(32)));
    const expires = new Date(Date.now() + SESSION_DAYS * 86400000).toISOString();
    const tokenHash = await digest(token);
    const results = await env.DB.batch([
      // Compare-and-swap against the credentials actually verified above;
      // also require the initiating session to still be live at commit time.
      env.DB.prepare(`UPDATE users SET password_hash = ?1, password_salt = ?2, password_iterations = ?3
        WHERE id = ?4 AND is_active = 1 AND password_hash=?5 AND password_salt=?6 AND password_iterations=?7
          AND EXISTS (SELECT 1 FROM sessions WHERE user_id=?4 AND token_hash=?8 AND julianday(expires_at)>julianday('now'))`)
        .bind(passwordData.password_hash, passwordData.password_salt, passwordData.password_iterations, sessionUser.id,
          account.password_hash, account.password_salt, account.password_iterations, tokenHash),
      // A fresh random salt identifies this successful rotation. A losing
      // concurrent request must neither revoke sessions nor insert its own.
      env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?1 AND EXISTS
        (SELECT 1 FROM users WHERE id=?1 AND password_hash=?2 AND password_salt=?3 AND is_active=1)`)
        .bind(sessionUser.id, passwordData.password_hash, passwordData.password_salt),
      env.DB.prepare(`INSERT INTO sessions (token_hash, user_id, expires_at)
        SELECT ?1, id, ?3 FROM users WHERE id=?2 AND password_hash=?4 AND password_salt=?5 AND is_active=1`)
        .bind(await digest(newToken), sessionUser.id, expires, passwordData.password_hash, passwordData.password_salt)
    ]);
    if (results[0]?.meta?.changes !== 1 || results[2]?.meta?.changes !== 1) {
      return Response.json({ error: "unauthorized" }, { status: 401, headers: { "cache-control": "no-store" } });
    }
    return Response.json({ ok: true }, { headers: { "set-cookie": sessionCookie(newToken), "cache-control": "no-store" } });
  }
  if (path === "/api/auth/logout" && request.method === "POST") {
    const token = cookieToken(request);
    if (token) await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?1").bind(await digest(token)).run();
    return Response.json({ ok: true }, { headers: { "set-cookie": sessionCookie("", 0) } });
  }
  if (path === "/api/auth/me" && request.method === "GET") {
    const user = await getSessionUser(request, env);
    return user ? Response.json({ user: { id: user.id, email: user.email } }) : Response.json({ error: "unauthorized" }, { status: 401 });
  }
  return Response.json({ error: "not_found" }, { status: 404 });
}


export async function handleAuth(request, env, path) {
  try {
    const response = await handleAuthRequest(request, env, path);
    // Account identifiers, authentication errors and session responses must
    // not be stored by browser or intermediary caches.
    const headers = new Headers(response.headers);
    headers.set("cache-control", "no-store");
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  } catch (error) {
    const message = String(error && error.message || error || "");
    if (/Network connection lost|Replica disconnected from primary|D1 DB reset because its code was updated|Internal error while starting up D1 DB storage caused object to be reset|Internal error in D1 DB storage caused object to be reset|Cannot resolve D1 DB due to transient issue on remote node|D1 DB is overloaded\. (?:Requests queued for too long|Too many requests queued)|D1 DB is overloaded\. Too many resources consumed within a 10 second window|D1 DB's isolate exceeded its memory limit and was reset|SQLITE_BUSY|SQLITE_LOCKED|database is locked|database is busy|\b7429\b/i.test(message)) {
      console.error("authentication database temporarily unavailable", error && error.message);
      return Response.json({ error: "database_unavailable" }, {
        status: 503,
        headers: { "cache-control": "no-store", "retry-after": "5" }
      });
    }
    if (/\bD1_(?:ERROR|EXEC_ERROR|TYPE_ERROR|COLUMN_NOTFOUND|BINDING_ERROR)\b|SQLITE_[A-Z_]+|database is locked|database is busy/i.test(message)) {
      console.error("authentication database operation failed", error && error.message);
      return Response.json({ error: "internal_error" }, { status: 500, headers: { "cache-control": "no-store" } });
    }
    throw error;
  }
}
