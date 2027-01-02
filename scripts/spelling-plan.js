// Works out which spelling words are due for review today.
// Run by the "Spelling daily set" scheduled task each morning.
//
//   node scripts/spelling-plan.js                       today's plan (New York date)
//   node scripts/spelling-plan.js --exclude storm,learn leave out today's new words
//   node scripts/spelling-plan.js --today 2027-01-05    plan for another date
//   node scripts/spelling-plan.js --unit "Unit 4"       name today's unit (default: the unit
//                                                        of the latest set with new words)
//   node scripts/spelling-plan.js --write               also write data/spelling/meta/srs.json
//
// Prints JSON: {today, currentUnit, shaky, spaced, older, waiting, olderWaiting, forecast}.
// shaky and spaced are the review words from the current unit, in order;
// older are the throwback words (at most 5), in order. See worker/src/srs.js.
//
// Throwback words = words in data/spelling/meta/older.json (added by hand;
// an entry with "missed": "YYYY-MM-DD" counts as a first-try miss that day)
// plus every word first taught in a unit other than the current one.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildStates, planReview, planOlder, forecast, GAPS, OLDER_GAPS } from "../worker/src/srs.js";
import { todayET } from "../worker/src/time.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = (k) => path.join(root, "data/spelling", k);
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };

const today = arg("--today") || todayET();
const exclude = (arg("--exclude") || "").split(",").map((s) => s.trim()).filter(Boolean);

function readAll(kind) {
  const d = dir(kind);
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d).filter((f) => f.endsWith(".json")).sort()
    .map((f) => JSON.parse(fs.readFileSync(path.join(d, f), "utf8")))
    .filter((r) => r.date && r.date <= today);
}

const results = [...readAll("results"), ...readAll("practice").map((r) => ({ ...r, mode: "random" }))];
const sets = readAll("sets");
const unitName = (u) => String(u || "").split(",")[0].trim() || null;

// Which unit each word was first taught in ("new" first, else where it first appeared).
const unitOf = new Map();
for (const pass of ["new", null]) for (const st of sets) for (const w of st.words || []) {
  const k = String(w.word).trim().toLowerCase();
  if (unitOf.has(k) || (pass && w.kind !== pass)) continue;
  if (unitName(st.unit) && unitName(st.unit) !== "Review") unitOf.set(k, unitName(st.unit));
}
const latestNew = [...sets].reverse().find((st) => (st.words || []).some((w) => w.kind === "new"));
const currentUnit = arg("--unit") || (latestNew ? unitName(latestNew.unit) : null);

const olderFile = path.join(dir("meta"), "older.json");
const olderBank = fs.existsSync(olderFile) ? (JSON.parse(fs.readFileSync(olderFile, "utf8")).words || []) : [];
const bank = [
  ...olderBank.map((w) => ({ word: String(w.word).trim(), from: w.from || null })),
  ...[...unitOf].filter(([, u]) => currentUnit && u !== currentUnit).map(([word, u]) => ({ word, from: u })),
];
const fromOf = new Map(bank.map((b) => [b.word.toLowerCase(), b.from]));
const seeds = olderBank.filter((w) => w.missed && w.missed <= today).map((w) => ({ word: String(w.word).trim(), date: w.missed, firstTry: false }));
const states = buildStates(results, { older: bank.map((b) => b.word), seeds });

// Latest sentence for each word, for random review in the app.
const sentence = new Map();
for (const s of sets) for (const w of s.words || []) if (w.sentence) sentence.set(w.word, w.sentence);

const plan = planReview(states, today, { exclude });
const older = planOlder(states, bank, today, { exclude });
const toOut = (s) => ({ word: s.word, step: s.step + 1, due: s.due, lastSeen: s.lastSeen });
const out = {
  today,
  currentUnit,
  shaky: plan.shaky.map(toOut),
  spaced: plan.spaced.map(toOut),
  older: older.words.map((s) => ({ word: s.word, why: s.why, from: fromOf.get(s.word.toLowerCase()) || null,
    step: s.step == null ? null : s.step + 1, due: s.due || null, lastSeen: s.lastSeen || null })),
  waiting: plan.waiting,
  olderWaiting: older.waiting,
  forecast: forecast(states, today, 14).filter((f) => f.due || f.waiting),
};

if (process.argv.includes("--write")) {
  fs.mkdirSync(dir("meta"), { recursive: true });
  const meta = {
    generatedFor: today,
    gaps: GAPS,
    olderGaps: OLDER_GAPS,
    currentUnit,
    note: "Written by the Spelling daily set task from results and practice files. Steps count from 1; step 8 means learned (step 6 for throwback words, which use olderGaps).",
    words: states.map((s) => ({
      word: s.word, older: s.older, from: fromOf.get(s.word.toLowerCase()) || unitOf.get(s.word.toLowerCase()) || null,
      step: s.step + 1, shaky: s.step === 0, since: s.since, due: s.due, lastSeen: s.lastSeen,
      seen: s.seen, learned: s.learned, sentence: sentence.get(s.word) || null,
    })),
  };
  fs.writeFileSync(path.join(dir("meta"), "srs.json"), JSON.stringify(meta, null, 2) + "\n");
}

console.log(JSON.stringify(out, null, 2));
