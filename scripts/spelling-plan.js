// Works out which spelling words are due for review today.
// Run by the "Spelling daily set" scheduled task each morning.
//
//   node scripts/spelling-plan.js                       today's plan (New York date)
//   node scripts/spelling-plan.js --exclude storm,learn leave out today's new words
//   node scripts/spelling-plan.js --today 2027-01-05    plan for another date
//   node scripts/spelling-plan.js --write               also write data/spelling/meta/srs.json
//
// Prints JSON: {today, shaky, spaced, waiting, forecast}. shaky and spaced are
// the review words to use, in order. See worker/src/srs.js for the rules.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildStates, planReview, forecast, GAPS } from "../worker/src/srs.js";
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
const states = buildStates(results);

// Latest sentence for each word, for random review in the app.
const sentence = new Map();
for (const s of readAll("sets")) for (const w of s.words || []) if (w.sentence) sentence.set(w.word, w.sentence);

const plan = planReview(states, today, { exclude });
const toOut = (s) => ({ word: s.word, step: s.step + 1, due: s.due, lastSeen: s.lastSeen });
const out = {
  today,
  shaky: plan.shaky.map(toOut),
  spaced: plan.spaced.map(toOut),
  waiting: plan.waiting,
  forecast: forecast(states, today, 14).filter((f) => f.due || f.waiting),
};

if (process.argv.includes("--write")) {
  fs.mkdirSync(dir("meta"), { recursive: true });
  const meta = {
    generatedFor: today,
    gaps: GAPS,
    note: "Written by the Spelling daily set task from results and practice files. Steps count from 1; step 8 means learned.",
    words: states.map((s) => ({
      word: s.word, step: s.step + 1, shaky: s.step === 0, since: s.since, due: s.due, lastSeen: s.lastSeen,
      seen: s.seen, learned: s.learned, sentence: sentence.get(s.word) || null,
    })),
  };
  fs.writeFileSync(path.join(dir("meta"), "srs.json"), JSON.stringify(meta, null, 2) + "\n");
}

console.log(JSON.stringify(out, null, 2));
