import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { handleApi } from "../worker/src/core.js";
import { isCommon, rareWords } from "../worker/src/rare.js";
import { COMMON } from "../worker/src/common-words.js";
import { minSeconds, validateNewsSet } from "../worker/src/news.js";

const sample = JSON.parse(fs.readFileSync(new URL("../dev/fixtures/news-sample.json", import.meta.url), "utf8"));

function memStore(files) {
  const kv = {};
  return {
    files, kv,
    async listDates(s, k) { return Object.keys(files).filter((p) => p.startsWith(`${s}/${k}/`)).map((p) => p.split("/")[2]); },
    async getJson(s, k, d) { const v = files[`${s}/${k}/${d}`]; return v ? structuredClone(v) : null; },
    async putJson(s, k, d, o) { files[`${s}/${k}/${d}`] = structuredClone(o); },
    async progressGet(key) { return kv[key] ? structuredClone(kv[key]) : null; },
    async progressPut(key, o) { kv[key] = structuredClone(o); },
    async progressDel(key) { delete kv[key]; },
  };
}
const call = async (store, method, path, body, now) => {
  const r = await handleApi(new Request(`http://x/api/${path}`, { method, body: body ? JSON.stringify(body) : undefined }), store, now);
  return { status: r.status, data: await r.json() };
};
const at = (iso) => new Date(iso);

test("news: sample file is valid, and bad files are caught", () => {
  assert.deepEqual(validateNewsSet(sample), []);
  const bad = structuredClone(sample);
  bad.stories[0].question.answer = 7;
  bad.stories[1].question.choices = ["A. one", "two", "three"];
  delete bad.stories[2].question.why;
  assert.equal(validateNewsSet(bad).length, 3);
});

test("news: time needed scales with length, 30 to 90 seconds", () => {
  assert.equal(minSeconds({ paragraphs: ["word ".repeat(250)] }), 50);
  assert.equal(minSeconds({ paragraphs: ["short"] }), 30);
  assert.equal(minSeconds({ paragraphs: ["word ".repeat(2000)] }), 90);
});

test("news: no answers before answering, time check, first answer only, result written", async () => {
  const store = memStore({ "news/sets/2026-12-06": sample });
  const t0 = at("2026-12-06T08:00:00-05:00");
  let r = await call(store, "GET", "news/2026-12-06", null, t0);
  assert.equal(r.status, 200);
  assert.equal(r.data.total, 3);
  for (const s of r.data.stories) {
    assert.equal(s.reveal, null);
    assert.deepEqual(Object.keys(s.question), ["prompt", "choices"]);
  }
  // answering before opening, or too soon after, is refused
  r = await call(store, "POST", "news/2026-12-06/answer", { n: 1, given: 1 }, t0);
  assert.equal(r.status, 409);
  await call(store, "POST", "news/2026-12-06/open", { n: 1 }, t0);
  r = await call(store, "POST", "news/2026-12-06/answer", { n: 1, given: 1 }, new Date(t0.getTime() + 10_000));
  assert.equal(r.status, 409);
  // after long enough it counts
  const later = new Date(t0.getTime() + 60_000);
  r = await call(store, "POST", "news/2026-12-06/answer", { n: 1, given: 0, seconds: 58 }, later);
  assert.equal(r.status, 200);
  assert.equal(r.data.correct, false);
  // a second answer does not change it
  r = await call(store, "POST", "news/2026-12-06/answer", { n: 1, given: 1 }, later);
  assert.equal(r.data.repeat, true);
  assert.equal(r.data.correct, false);
  const res = store.files["news/results/2026-12-06"];
  assert.equal(res.read, 1);
  assert.equal(res.right, 0);
  assert.equal(res.total, 3);
  assert.equal(res.source, "app");
  assert.equal(res.stories[0].late, false);
  assert.equal(res.stories[0].seconds, 58);
  assert.equal(res.stories[1].read, false);
  // the result survives losing the half-day memory
  delete store.kv["news:2026-12-06"];
  r = await call(store, "GET", "news/2026-12-06", null, later);
  assert.equal(r.data.stories[0].read, true);
  assert.equal(r.data.read, 1);
});

test("news: late reading counts in the open week, closed week is view-only", async () => {
  const store = memStore({ "news/sets/2026-12-01": { ...structuredClone(sample), date: "2026-12-01" } });
  const sat = at("2026-12-05T10:00:00-05:00");
  await call(store, "POST", "news/2026-12-01/open", { n: 2 }, sat);
  let r = await call(store, "POST", "news/2026-12-01/answer", { n: 2, given: 2 }, new Date(sat.getTime() + 60_000));
  assert.equal(r.data.correct, true);
  assert.equal(store.files["news/results/2026-12-01"].stories[1].late, true);
  const closed = at("2026-12-06T19:53:00-05:00");
  r = await call(store, "GET", "news/2026-12-01", null, closed);
  assert.equal(r.data.editable, false);
  assert.notEqual(r.data.stories[0].reveal, null);
  r = await call(store, "POST", "news/2026-12-01/answer", { n: 1, given: 1 }, closed);
  assert.equal(r.status, 409);
});

test("news does not change the day colour", async () => {
  const store = memStore({ "news/sets/2026-12-06": sample, "english/sets/2026-12-06": { questions: [] }, "math/sets/2026-12-06": { questions: [] } });
  const r = await call(store, "GET", "status", null, at("2026-12-06T08:00:00-05:00"));
  const d = r.data.days.find((x) => x.date === "2026-12-06");
  assert.equal(d.offered.news, true);
  assert.equal(d.state, "missed");
});

test("news: read aloud is saved apart from the answers, same reading replaced, closed week ignored", async () => {
  const store = memStore({ "news/sets/2026-12-06": sample });
  const t = at("2026-12-06T10:00:00-05:00"), id = "2026-12-06T15:00:00.000Z";
  const reading = { id, finished: false, wordsTotal: 100, wordsRead: 40, seconds: 30, missed: [{ word: "robots", heard: ["robot", "robot"], x: 1 }], fixed: [] };
  const send = (r, now = t, n = 2) => call(store, "POST", "news/2026-12-06/aloud", { n, reading: r }, now);
  assert.equal((await send(reading)).status, 200);
  await send({ ...reading, finished: true, wordsRead: 98, seconds: 60 });
  await send({ ...reading, id: "2026-12-06T16:00:00.000Z" });
  await send(reading, t, 1);
  const f = store.files["news/aloud/2026-12-06"];
  assert.deepEqual(f.stories.map((s) => [s.n, s.readings.length]), [[1, 1], [2, 2]]);
  assert.deepEqual(f.stories[1].readings[0], { id, finished: true, wordsTotal: 100, wordsRead: 98, seconds: 60, wpm: 98, missed: [{ word: "robots", heard: ["robot", "robot"] }], fixed: [], late: false });
  assert.equal(store.files["news/results/2026-12-06"], undefined);
  assert.equal((await send({ ...reading, id: "../x" })).status, 400);
  assert.equal((await send({ ...reading, seconds: 0 })).status, 400);
  assert.equal((await send(reading, t, 9)).status, 400);
  const before = JSON.stringify(f);
  assert.equal((await send(reading, at("2026-12-06T19:53:00-05:00"))).data.closed, true);
  assert.equal(JSON.stringify(store.files["news/aloud/2026-12-06"]), before);
});

test("rare words: on the list or not, and sent with the story", async () => {
  for (const w of COMMON.trim().split("\n")) assert.equal(isCommon(w), true, w);
  for (const w of ["aaaaaa", "thaumatin", "zzzzzz", "molecul", "sensorz"]) assert.equal(isCommon(w), false, w);
  const st = { paragraphs: ["Thaumatin is a see-through protein. On Tuesday the robot's thaumatin sensors saw Jezero."] };
  assert.deepEqual(rareWords(st), ["thaumatin"]);
  const store = memStore({ "news/sets/2026-12-06": sample });
  const r = await call(store, "GET", "news/2026-12-06", null, at("2026-12-06T08:00:00-05:00"));
  assert.ok(r.data.stories.every((s) => Array.isArray(s.rare)));
});
