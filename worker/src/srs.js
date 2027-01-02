// Spaced repetition for spelling words (a Leitner ladder).
//
// Every word sits on a step. Each step has a gap, in days, before the word
// comes back:   1, 3, 7, 14, 30, 60, 120   then the word is "learned".
//
// - Right on the first try, when the gap is up: move up one step.
// - Right on the first try, but early (it came back sooner for another
//   reason): stay on the same step. Seeing a word again the next day does not
//   prove it will stick for a month.
// - Wrong on the first try (daily list or random review): back to step 1
//   (the 1-day gap). That is the same as being "shaky".
// - Random review never moves a word up, only down.
//
// Gaps are spread out by about 15% either way (30 days becomes 26 to 34), so
// words learned on the same day do not all come back on the same day. The
// spread is worked out from the word itself, so the answer is the same every
// time it is calculated. On top of that, at most a few spaced words go into
// one day's list; the rest wait a day.
//
// Throwback words: older words he is expected to know already (earlier units,
// and words added by hand to data/spelling/meta/older.json, like kindergarten
// words). They climb their own, longer ladder: 1 (only after a miss), 14, 30,
// 60, 120, then learned. Right the first time he sees one: straight to 14 days.
// Up to 5 throwback words go at the end of each day's list: missed ones first,
// then ones whose gap is up, then ones he has not seen yet, in bank order.
// Agreed with V, Jan 2 2027. Once a newer unit starts, every earlier unit's
// words become throwback words.
//
// Nothing extra is stored to make this work: the step of every word is worked
// out again each morning from the results files. data/spelling/meta/srs.json
// is a copy of that, written by the daily task, for the Worker to read.

import { addDays } from "./time.js";

export const GAPS = [1, 3, 7, 14, 30, 60, 120];
export const LEARNED = GAPS.length;          // step 7 = past the 120-day check
export const SPREAD = 0.15;
export const DAILY_SHAKY_MAX = 10;
export const DAILY_SPACED_MAX = 5;
export const RANDOM_SIZE = 10;
export const OLDER_GAPS = [1, 14, 30, 60, 120];
export const DAILY_OLDER_MAX = 5;

// FNV-1a, turned into a number from 0 up to (not including) 1.
function hash01(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0) / 0x100000000;
}

export function daysBetween(a, b) {
  return Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000);
}

// The gap for this word on this step, spread out by up to SPREAD either way.
export function gapFor(word, step, since, gaps = GAPS) {
  const g = gaps[step];
  const spread = Math.round(g * SPREAD);
  if (!spread) return g;
  return g - spread + Math.floor(hash01(`${word}|${step}|${since}`) * (2 * spread + 1));
}

// events: [{date, firstTry, mode: "daily" | "random"}], oldest first.
// step is 0-based here (0 = the 1-day gap); the app and the notes call it step 1.
export function wordState(word, events, gaps = GAPS) {
  const top = gaps.length;
  let step = null, since = null, lastSeen = null, seen = 0;
  for (const e of events) {
    seen += 1;
    lastSeen = e.date;
    if (step === null) { step = e.firstTry ? 1 : 0; since = e.date; continue; }
    if (!e.firstTry) { step = 0; since = e.date; continue; }
    if (e.mode === "random" || step >= top) continue;
    if (daysBetween(since, e.date) >= gapFor(word, step, since, gaps)) { step += 1; since = e.date; }
  }
  const learned = step !== null && step >= top;
  return {
    word, step, since, lastSeen, seen, learned,
    due: step === null || learned ? null : addDays(since, gapFor(word, step, since, gaps)),
  };
}

// results: [{date, mode?, completedAt?, words: [{word, firstTry}]}]
// Returns one state per word ever practiced, sorted by word.
// older: words on the throwback ladder (state gets older: true).
// seeds: [{word, date, firstTry}] misses noted by hand (e.g. "said" from
// kindergarten), counted like a daily answer on that date.
export function buildStates(results, { older = [], seeds = [] } = {}) {
  const isOlder = new Set(older.map((w) => String(w).trim().toLowerCase()));
  const ordered = [...results].sort((a, b) =>
    a.date === b.date ? String(a.completedAt || "").localeCompare(String(b.completedAt || "")) : a.date.localeCompare(b.date));
  const events = new Map();
  for (const r of ordered) {
    const mode = r.mode === "random" ? "random" : "daily";
    for (const w of r.words || []) {
      const key = String(w.word).trim();
      if (!events.has(key)) events.set(key, []);
      events.get(key).push({ date: r.date, firstTry: !!w.firstTry, mode });
    }
  }
  for (const sd of seeds) {
    const key = String(sd.word).trim();
    if (!events.has(key)) events.set(key, []);
    const list = events.get(key);
    list.push({ date: sd.date, firstTry: !!sd.firstTry, mode: "daily" });
    list.sort((a, b) => a.date.localeCompare(b.date));   // stable: same-day answers keep their order
  }
  return [...events.keys()].sort().map((w) => {
    const old = isOlder.has(w.toLowerCase());
    return { ...wordState(w, events.get(w), old ? OLDER_GAPS : GAPS), older: old };
  });
}

// Review words for one day's list: shaky words first (missed last time),
// then spaced words whose gap is up, oldest due first. Words in `exclude`
// (today's new words) are left out.
export function planReview(states, today, { exclude = [], shakyMax = DAILY_SHAKY_MAX, spacedMax = DAILY_SPACED_MAX } = {}) {
  const ex = new Set(exclude.map((w) => w.toLowerCase()));
  const due = states.filter((s) => !s.older && s.due && s.due <= today && !ex.has(s.word.toLowerCase()));
  const byDue = (a, b) => a.due.localeCompare(b.due) || a.word.localeCompare(b.word);
  const shaky = due.filter((s) => s.step === 0).sort(byDue);
  const spaced = due.filter((s) => s.step > 0).sort(byDue);
  return {
    shaky: shaky.slice(0, shakyMax),
    spaced: spaced.slice(0, spacedMax),
    waiting: { shaky: Math.max(0, shaky.length - shakyMax), spaced: Math.max(0, spaced.length - spacedMax) },
  };
}

// Throwback words for one day's list, at most `max`: missed ones first, then
// ones whose gap is up (oldest due first), then words from the bank he has
// never seen, in bank order. bank: [{word}] from older.json plus earlier units.
export function planOlder(states, bank, today, { exclude = [], max = DAILY_OLDER_MAX } = {}) {
  const ex = new Set(exclude.map((w) => w.toLowerCase()));
  const byDue = (a, b) => a.due.localeCompare(b.due) || a.word.localeCompare(b.word);
  const known = new Map(states.map((s) => [s.word.toLowerCase(), s]));
  const due = states.filter((s) => s.older && s.due && s.due <= today && !ex.has(s.word.toLowerCase()));
  const shaky = due.filter((s) => s.step === 0).sort(byDue);
  const spaced = due.filter((s) => s.step > 0).sort(byDue);
  const seen = new Set();
  const unseen = [];
  for (const b of bank) {
    const k = String(b.word).trim().toLowerCase();
    if (seen.has(k) || ex.has(k) || known.has(k)) continue;
    seen.add(k);
    unseen.push({ word: String(b.word).trim(), from: b.from || null });
  }
  const pick = [...shaky.map((s) => ({ ...s, why: "missed" })), ...spaced.map((s) => ({ ...s, why: "due" })),
    ...unseen.map((u) => ({ ...u, why: "first time" }))].slice(0, max);
  return {
    words: pick,
    waiting: { due: Math.max(0, shaky.length + spaced.length - max), unseen: unseen.length - pick.filter((p) => p.why === "first time").length },
  };
}

// How many spaced words fall due on each of the next `days` days, counting the
// daily cap: shows whether a pile is building up.
export function forecast(states, today, days = 30, spacedMax = DAILY_SPACED_MAX) {
  const out = [];
  let backlog = 0;
  for (let i = 0; i < days; i++) {
    const d = addDays(today, i);
    const fresh = states.filter((s) => !s.older && s.step > 0 && s.due && (i === 0 ? s.due <= d : s.due === d)).length;
    backlog += fresh;
    const shown = Math.min(backlog, spacedMax);
    backlog -= shown;
    out.push({ date: d, due: fresh, shown, waiting: backlog });
  }
  return out;
}

// Random review: words he has already practiced, more likely the longer since
// he last saw them. words: the list in data/spelling/meta/srs.json. Shaky words are skipped (they are in the daily list), and
// so are words seen in the last 2 days, unless that leaves too few.
export function pickRandomOld(words, today, n = RANDOM_SIZE, rand = Math.random) {
  const usable = words.filter((w) => w.sentence && w.lastSeen);
  let pool = usable.filter((w) => !w.shaky && daysBetween(w.lastSeen, today) >= 2);
  if (pool.length < n) pool = usable.filter((w) => !w.shaky);
  if (pool.length < n) pool = usable;
  pool = pool.map((w) => ({ w, weight: Math.max(1, daysBetween(w.lastSeen, today)) + (w.learned ? 14 : 0) }));
  const picked = [];
  while (picked.length < n && pool.length) {
    const total = pool.reduce((t, p) => t + p.weight, 0);
    let r = rand() * total, i = 0;
    while (i < pool.length - 1 && (r -= pool[i].weight) >= 0) i++;
    picked.push(pool[i].w);
    pool.splice(i, 1);
  }
  return picked;
}
