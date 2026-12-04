const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store"
};

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...JSON_HEADERS, ...extraHeaders }
  });
}

function notFound() {
  return json({ error: "not_found" }, 404);
}

async function serveAsset(env, pathname, request) {
  const url = new URL(request.url);
  url.pathname = pathname;
  url.search = "";
  return env.ASSETS.fetch(new Request(url, request));
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\\/+$/, "") || "/";

    if (request.method !== "GET" && request.method !== "HEAD") {
      return json({ error: "method_not_allowed" }, 405, { allow: "GET, HEAD" });
    }

    if (path === "/api/health") {
      return json({ ok: true, service: "qr-menu-platform", version: 1 });
    }

    const menuApi = path.match(/^\\/api\\/public\\/([a-z0-9-]+)\\/menu$/);
    if (menuApi) {
      const slug = menuApi[1];
      if (slug !== "cartel") return notFound();

      const response = await serveAsset(env, "/menus/cartel.json", request);
      if (!response.ok) return notFound();

      return new Response(response.body, {
        status: 200,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff"
        }
      });
    }

    if (path === "/menus/cartel.json") {
      return serveAsset(env, path, request);
    }

    if (path === "/" || path === "/cartel") {
      return serveAsset(env, "/index.html", request);
    }

    if (path === "/demo" || path === "/demo/") {
      return serveAsset(env, "/demo/index.html", request);
    }

    // During the first migration stage, Cartel is the only registered restaurant.
    // Unknown slugs must not receive the Cartel page or a misleading SPA fallback.
    if (/^\\/[a-z0-9-]+$/.test(path)) return notFound();

    return notFound();
  }
};
