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
async function verifyPassword(password, user) {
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
    WHERE s.token_hash = ?1 AND s.expires_at > CURRENT_TIMESTAMP AND u.is_active = 1
    LIMIT 1
  `).bind(tokenHash).first();
  return row || null;
}
export async function handleAuth(request, env, path) {
  if (!env.DB) return Response.json({ error: "database_unavailable" }, { status: 503 });
  if (path === "/api/auth/login" && request.method === "POST") {
    const requestSize = Number(request.headers.get("content-length") || 0);
    if (requestSize > 8192) return Response.json({ error: "payload_too_large" }, { status: 413 });
    let body;
    try {
      const raw = await request.text();
      if (new TextEncoder().encode(raw).length > 8192) return Response.json({ error: "payload_too_large" }, { status: 413 });
      body = JSON.parse(raw);
    } catch { return Response.json({ error: "invalid_json" }, { status: 400 }); }
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 1 || password.length > 200) {
      return Response.json({ error: "invalid_credentials" }, { status: 401 });
    }
    const user = await env.DB.prepare("SELECT * FROM users WHERE email = ?1 AND is_active = 1 LIMIT 1").bind(email).first();
    if (!user || !(await verifyPassword(password, user))) {
      return Response.json({ error: "invalid_credentials" }, { status: 401 });
    }
    const membership = await env.DB.prepare("SELECT 1 AS ok FROM restaurant_users WHERE user_id = ?1 LIMIT 1").bind(user.id).first();
    if (!membership && !user.is_platform_admin) return Response.json({ error: "invalid_credentials" }, { status: 401 });
    const token = hex(crypto.getRandomValues(new Uint8Array(32)));
    const expires = new Date(Date.now() + SESSION_DAYS * 86400000).toISOString();
    await env.DB.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?1, ?2, ?3)")
      .bind(await digest(token), user.id, expires).run();
    return Response.json({ ok: true, email: user.email }, { headers: { "set-cookie": sessionCookie(token) } });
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
