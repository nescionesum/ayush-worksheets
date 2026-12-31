// Local test server: serves the app and the same API the Worker runs, but
// reads and writes plain files instead of GitHub and KV.
//
//   node dev/server.js             uses the real data/ folder
//   node dev/server.js --demo      builds a throwaway copy in dev/.demo from
//                                  fixtures, with Ayush's real completion dates
//   FAKE_NOW=2026-12-06T18:00:00-05:00 node dev/server.js --demo
//
// App key in dev is "dev".

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { handleApi } from "../worker/src/core.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const demo = process.argv.includes("--demo");
const dataDir = demo ? path.join(root, "dev/.demo") : path.join(root, "data");
const port = Number(process.env.PORT || 8787);
const startedAt = Date.now();

if (demo) { buildDemo(); addDemoSpelling(); addDemoNews(); }

function buildDemo() {
  fs.rmSync(dataDir, { recursive: true, force: true });
  const done = {
    english: "11-11 11-12 11-13 11-14 11-17 11-18 11-19 11-20 11-21 11-22 11-23 11-27 11-28 11-29 11-30 12-01 12-04",
    math: "11-13 11-17 11-18 11-19 11-20 11-21 11-22 11-23 11-26 11-27 11-28 11-29 11-30 12-01 12-04",
  };
  const firstSet = { english: "2026-11-11", math: "2026-11-13" };
  for (const subject of ["english", "math"]) {
    const fixture = JSON.parse(fs.readFileSync(path.join(root, `dev/fixtures/${subject}-2026-12-06.json`), "utf8"));
    fs.mkdirSync(path.join(dataDir, subject, "sets"), { recursive: true });
    fs.mkdirSync(path.join(dataDir, subject, "results"), { recursive: true });
    for (let d = firstSet[subject]; d <= "2026-12-06"; d = next(d)) {
      write(subject, "sets", d, { ...fixture, date: d });
    }
    for (const md of done[subject].split(" ")) {
      const d = `2026-${md}`;
      const responses = fixture.questions.map((q, i) => ({ given: subject === "english" ? q.answer : (q.accept ? q.accept[0] : q.answer), correct: i % 4 !== 3 }));
      if (subject === "english") {
        write(subject, "results", d, { date: d, score: 8, total: 10, answers: responses.map((r, i) => (r.correct ? fixture.questions[i].answer : (fixture.questions[i].answer + 1) % 4)), perSkill: {}, felt: "right", completedAt: `${d}T20:00:00Z` });
      } else {
        write(subject, "results", d, { date: d, score: 6, total: 8, leapRight: 1, leapTotal: 2, perSkill: {}, responses: responses.map((r, i) => ({ n: i + 1, given: r.given, correct: r.correct })), felt: "right", completedAt: `${d}T20:00:00Z` });
      }
    }
  }
}
function addDemoSpelling() {
  const src = path.join(root, "data/spelling/sets/2026-12-07.json");
  if (fs.existsSync(src)) write("spelling", "sets", "2026-12-06", { ...JSON.parse(fs.readFileSync(src, "utf8")), date: "2026-12-06" });
}
function addDemoNews() {
  write("news", "sets", "2026-12-06", JSON.parse(fs.readFileSync(path.join(root, "dev/fixtures/news-sample.json"), "utf8")));
}
function next(d) {
  const t = new Date(d + "T00:00:00Z");
  t.setUTCDate(t.getUTCDate() + 1);
  return t.toISOString().slice(0, 10);
}
function file(subject, kind, date) { return path.join(dataDir, subject, kind, `${date}.json`); }
function write(subject, kind, date, obj) {
  fs.mkdirSync(path.dirname(file(subject, kind, date)), { recursive: true });
  fs.writeFileSync(file(subject, kind, date), JSON.stringify(obj, null, 2) + "\n");
}

const progressFile = path.join(dataDir, ".progress.json");
const readProgress = () => (fs.existsSync(progressFile) ? JSON.parse(fs.readFileSync(progressFile, "utf8")) : {});
const store = {
  async listDates(subject, kind) {
    const dir = path.join(dataDir, subject, kind);
    return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, 10)) : [];
  },
  async getJson(subject, kind, date) {
    const f = file(subject, kind, date);
    return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : null;
  },
  async putJson(subject, kind, date, obj) { write(subject, kind, date, obj); },
  async progressGet(key) { return readProgress()[key] || null; },
  async progressPut(key, obj) { const p = readProgress(); p[key] = obj; fs.writeFileSync(progressFile, JSON.stringify(p)); },
  async progressDel(key) { const p = readProgress(); delete p[key]; fs.writeFileSync(progressFile, JSON.stringify(p)); },
};

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml" };

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  if (url.pathname.startsWith("/api/")) {
    if ((req.headers.authorization || "") !== "Bearer dev") {
      res.writeHead(401, { "content-type": "application/json" });
      return res.end(JSON.stringify({ error: "Wrong or missing app key." }));
    }
    const body = await new Promise((r) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => r(b)); });
    const request = new Request(url, { method: req.method, headers: req.headers, body: req.method === "GET" ? undefined : body });
    // FAKE_NOW sets the starting time; the clock then runs forward normally.
    const now = process.env.FAKE_NOW ? new Date(Date.parse(process.env.FAKE_NOW) + (Date.now() - startedAt)) : new Date();
    const response = await handleApi(request, store, now);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    return res.end(await response.text());
  }
  let p = path.join(root, "app", decodeURIComponent(url.pathname));
  if (!p.startsWith(path.join(root, "app"))) { res.writeHead(403); return res.end(); }
  if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) p = path.join(root, "app/index.html");
  res.writeHead(200, { "content-type": TYPES[path.extname(p)] || "application/octet-stream" });
  fs.createReadStream(p).pipe(res);
}).listen(port, () => console.log(`http://localhost:${port}  (data: ${dataDir})`));
