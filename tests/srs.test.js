import { test } from "node:test";
import assert from "node:assert/strict";
import { GAPS, LEARNED, OLDER_GAPS, gapFor, wordState, buildStates, planReview, planOlder, pickRandomOld, forecast } from "../worker/src/srs.js";
import { handleApi } from "../worker/src/core.js";
import { addDays } from "../worker/src/time.js";

const ev = (date, firstTry, mode = "daily") => ({ date, firstTry, mode });

test("gaps are spread by about 15% and stay the same each time", () => {
  for (let step = 0; step < GAPS.length; step++) {
    const g = GAPS[step], s = Math.round(g * 0.15);
    for (const w of ["storm", "learn", "butter", "female", "photos"]) {
      const x = gapFor(w, step, "2026-12-01");
      assert.ok(x >= g - s && x <= g + s, `${w} step ${step}: ${x}`);
      assert.equal(x, gapFor(w, step, "2026-12-01"));
    }
  }
  // words learned the same day do not all come back the same day
  const words = Array.from({ length: 30 }, (_, i) => `word${i}`);
  const days = new Set(words.map((w) => gapFor(w, 4, "2026-12-01")));
  assert.ok(days.size >= 5, `30-day gaps spread over ${days.size} days`);
});

test("climbs one step when right after the gap, back to the start on a miss", () => {
  const w = "garden";
  let s = wordState(w, [ev("2026-12-01", true)]);
  assert.equal(s.step, 1);
  assert.equal(s.due, addDays("2026-12-01", 3));
  s = wordState(w, [ev("2026-12-01", true), ev("2026-12-04", true)]);
  assert.equal(s.step, 2);
  s = wordState(w, [ev("2026-12-01", true), ev("2026-12-04", true), ev("2026-12-20", false)]);
  assert.equal(s.step, 0);
  assert.equal(s.due, "2026-12-21");
});

test("being right early does not move a word up", () => {
  const s = wordState("silver", [ev("2026-12-01", true), ev("2026-12-02", true), ev("2026-12-03", true)]);
  assert.equal(s.step, 1);
  assert.equal(s.since, "2026-12-01");
});

test("random review can send a word back but never forward", () => {
  const base = [ev("2026-12-01", true), ev("2026-12-04", true)];
  assert.equal(wordState("pair", [...base, ev("2026-12-30", true, "random")]).step, 2);
  assert.equal(wordState("pair", [...base, ev("2026-12-30", false, "random")]).step, 0);
});

test("a word is learned after passing the 120-day check", () => {
  let date = "2026-01-01";
  const events = [ev(date, true)];
  for (let step = 1; step < GAPS.length; step++) {
    date = addDays(date, GAPS[step] + 20);
    events.push(ev(date, true));
  }
  const s = wordState("thunder", events);
  assert.equal(s.step, LEARNED);
  assert.equal(s.learned, true);
  assert.equal(s.due, null);
});

test("daily list: shaky first, at most 5 spaced, today's new words left out", () => {
  const results = [{ date: "2026-12-01", words: Array.from({ length: 12 }, (_, i) => ({ word: `w${i}`, firstTry: i > 1 })) }];
  const states = buildStates(results);
  const plan = planReview(states, "2026-12-20", { exclude: ["w5"] });
  assert.deepEqual(plan.shaky.map((s) => s.word), ["w0", "w1"]);
  assert.equal(plan.spaced.length, 5);
  assert.ok(!plan.spaced.some((s) => s.word === "w5"));
  assert.equal(plan.waiting.spaced, 4);
  const f = forecast(states, "2026-12-20", 3);
  assert.deepEqual(f.map((d) => d.shown), [5, 5, 0]);
});

test("random review picks old words, not shaky ones", () => {
  const words = Array.from({ length: 20 }, (_, i) => ({ word: `w${i}`, sentence: `This is w${i}.`, step: 3, shaky: i < 3, lastSeen: "2026-12-01" }));
  let r = 0.37;
  const rand = () => (r = (r * 9301 + 49297) % 233280 / 233280);
  const picked = pickRandomOld(words, "2026-12-31", 10, rand);
  assert.equal(picked.length, 10);
  assert.equal(new Set(picked.map((w) => w.word)).size, 10);
  assert.ok(!picked.some((w) => w.shaky));
});

function memStore(files) {
  const kv = {};
  return {
    files,
    async listDates(subject, kind) { return Object.keys(files).filter((k) => k.startsWith(`${subject}/${kind}/`)).map((k) => k.split("/")[2]); },
    async getJson(subject, kind, date) { return files[`${subject}/${kind}/${date}`] || null; },
    async putJson(subject, kind, date, obj) { files[`${subject}/${kind}/${date}`] = obj; },
    async progressGet(k) { return kv[k] || null; },
    async progressPut(k, v) { kv[k] = JSON.parse(JSON.stringify(v)); },
    async progressDel(k) { delete kv[k]; },
  };
}

test("random review API: start, resume, check, finish", async () => {
  const words = Array.from({ length: 12 }, (_, i) => ({ word: `word${i}`, sentence: `Say word${i}.`, step: 3, shaky: false, lastSeen: "2026-12-10" }));
  const store = memStore({ "spelling/meta/srs": { words } });
  const now = new Date("2026-12-31T15:04:05Z");
  const call = async (method, p, body) => {
    const res = await handleApi(new Request(`http://x/api/${p}`, { method, body: body ? JSON.stringify(body) : undefined }), store, now, () => 0.5);
    return { status: res.status, data: await res.json() };
  };
  const a = await call("POST", "practice/start", {});
  assert.equal(a.status, 200);
  assert.match(a.data.id, /^2026-12-31-\d{6}$/);
  const again = await call("POST", "practice/start", {});
  assert.equal(again.data.id, a.data.id);
  assert.equal(again.data.resumed, true);

  const sheet = await call("GET", `practice/${a.data.id}`);
  assert.equal(sheet.data.set.words.length, 10);
  for (let i = 0; i < 10; i++) {
    const w = sheet.data.set.words[i].word;
    await call("POST", `practice/${a.data.id}/check`, { n: i + 1, given: i === 0 ? "wrong" : w });
    if (i === 0) for (let t = 0; t < 2; t++) await call("POST", `practice/${a.data.id}/check`, { n: 1, given: "wrong" });
  }
  const fin = await call("POST", `practice/${a.data.id}/finish`, {});
  assert.equal(fin.status, 200);
  const saved = store.files[`spelling/practice/${a.data.id}`];
  assert.equal(saved.mode, "random");
  assert.equal(saved.score, 9);
  assert.equal(saved.late, undefined);
  assert.ok(saved.words[0].sentence);
  // the streak's status is unchanged by practice
  const st = await call("GET", "status");
  assert.equal(st.status, 200);
  const next = await call("POST", "practice/start", {});
  assert.notEqual(next.data.id, undefined);
  assert.equal(next.data.resumed, false);
});

test("throwback words skip the early steps: first right goes to about 14 days", () => {
  const [s] = buildStates([{ date: "2027-01-02", words: [{ word: "night", firstTry: true }] }], { older: ["night"] });
  assert.equal(s.older, true);
  assert.equal(s.step, 1);
  const gap = gapFor("night", 1, "2027-01-02", OLDER_GAPS);
  assert.ok(gap >= 12 && gap <= 16);
  assert.equal(s.due, addDays("2027-01-02", gap));
  // right again once the gap is up: 30-day step; four checks in all to learned
  const d2 = addDays("2027-01-02", gap);
  const t = wordState("night", [ev("2027-01-02", true), ev(d2, true)], OLDER_GAPS);
  assert.equal(t.step, 2);
});

test("a hand-noted miss makes a throwback word come back the next day", () => {
  const [s] = buildStates([], { older: ["said"], seeds: [{ word: "said", date: "2027-01-02", firstTry: false }] });
  assert.equal(s.step, 0);
  assert.equal(s.due, "2027-01-03");
});

test("throwback words stay out of the main review and fill at most 5 slots", () => {
  const results = [
    { date: "2027-01-01", words: [{ word: "storm", firstTry: false }, { word: "said", firstTry: false }, { word: "crib", firstTry: true }] },
  ];
  const states = buildStates(results, { older: ["said", "crib", "night", "tries", "thin", "kind", "shy"] });
  const main = planReview(states, "2027-01-02");
  assert.deepEqual(main.shaky.map((s) => s.word), ["storm"]);
  const bank = ["said", "crib", "night", "tries", "thin", "kind", "shy"].map((word) => ({ word }));
  const o = planOlder(states, bank, "2027-01-02");
  assert.deepEqual(o.words.map((w) => [w.word, w.why]),
    [["said", "missed"], ["night", "first time"], ["tries", "first time"], ["thin", "first time"], ["kind", "first time"]]);
  assert.equal(o.waiting.unseen, 1);
  assert.equal(planOlder(states, bank, "2027-01-02", { exclude: ["night"] }).words[1].word, "tries");
});
