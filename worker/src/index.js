// Cloudflare Worker entry. Serves the app (static files from /app) and the
// /api routes. Every API call needs the app key, which is set once on the
// phone the first time the app opens.

import { handleApi } from "./core.js";
import { githubStore } from "./github-store.js";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);

    const auth = request.headers.get("authorization") || "";
    if (!env.APP_KEY || auth !== `Bearer ${env.APP_KEY}`) {
      return new Response(JSON.stringify({ error: "Wrong or missing app key." }), {
        status: 401, headers: { "content-type": "application/json" },
      });
    }
    return handleApi(request, githubStore(env));
  },
};
