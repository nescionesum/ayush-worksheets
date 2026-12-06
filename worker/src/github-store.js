// Storage on Cloudflare: worksheets and results are files in this GitHub
// repo; half-finished sheets sit in Workers KV until he presses Finish.

const API = "https://api.github.com";

export function githubStore(env) {
  const repo = env.GITHUB_REPO;              // "nescionesum/ayush-worksheets"
  const branch = env.GITHUB_BRANCH || "main";
  const headers = {
    authorization: `Bearer ${env.GITHUB_TOKEN}`,
    accept: "application/vnd.github+json",
    "user-agent": "ayush-worksheets-worker",
    "x-github-api-version": "2022-11-28",
  };
  const path = (subject, kind, date) => `data/${subject}/${kind}/${date}.json`;

  async function gh(method, p, body) {
    const res = await fetch(`${API}/repos/${repo}/contents/${p}${method === "GET" ? `?ref=${branch}` : ""}`, {
      method, headers, body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`GitHub ${method} ${p}: ${res.status} ${await res.text()}`);
    return res.json();
  }

  function decode(b64) {
    const bin = atob(b64.replace(/\n/g, ""));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  }
  function encode(text) {
    const bytes = new TextEncoder().encode(text);
    let bin = "";
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin);
  }

  return {
    async listDates(subject, kind) {
      const items = await gh("GET", `data/${subject}/${kind}`);
      if (!Array.isArray(items)) return [];
      return items.filter((i) => i.name.endsWith(".json")).map((i) => i.name.slice(0, 10));
    },
    async getJson(subject, kind, date) {
      const f = await gh("GET", path(subject, kind, date));
      return f ? JSON.parse(decode(f.content)) : null;
    },
    async putJson(subject, kind, date, obj) {
      const p = path(subject, kind, date);
      const existing = await gh("GET", p);
      await gh("PUT", p, {
        message: `${subject} ${kind} ${date} (from app)`,
        content: encode(JSON.stringify(obj, null, 2) + "\n"),
        branch,
        sha: existing ? existing.sha : undefined,
      });
    },
    async progressGet(key) {
      const v = await env.PROGRESS.get(key);
      return v ? JSON.parse(v) : null;
    },
    async progressPut(key, obj) {
      // Unfinished sheets expire after 10 days; the week closes before then.
      await env.PROGRESS.put(key, JSON.stringify(obj), { expirationTtl: 60 * 60 * 24 * 10 });
    },
    async progressDel(key) {
      await env.PROGRESS.delete(key);
    },
  };
}
