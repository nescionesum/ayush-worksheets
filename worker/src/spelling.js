// Spelling: the phone says the word and a sentence, Ayush types it.
// A missed word comes back later in the same session, at most 3 tries in all.
// Score = words right on the first try.
//
// Set file  data/spelling/sets/YYYY-MM-DD.json
//   {date, unit, words: [{word, sentence, kind: "new" | "review" | "throwback", from?}]}
//   "throwback" = an older word (earlier unit or data/spelling/meta/older.json), shown with its own chip.
// Result    data/spelling/results/YYYY-MM-DD.json
//   {date, unit, score, total, words: [{word, kind, attempts: [..], firstTry, gotIt}], completedAt, source, late}
// Random review results go to data/spelling/practice/<id>.json (see core.js);
// which words are due for review is worked out in srs.js.

export const MAX_TRIES = 3;

export const normSpelling = (s) => String(s ?? "").trim().toLowerCase().replace(/\s+/g, " ").replace(/[’‘]/g, "'");

export function wordDone(word, attempts) {
  if (!attempts || !attempts.length) return false;
  return attempts.some((a) => normSpelling(a) === normSpelling(word)) || attempts.length >= MAX_TRIES;
}

export function checkSpelling(set, progress, n, given) {
  const i = Number(n) - 1;
  const w = set.words[i];
  if (!w) return { error: "No such word." };
  const attempts = progress.attempts[i] || [];
  if (wordDone(w.word, attempts)) {
    return { repeat: true, correct: attempts.some((a) => normSpelling(a) === normSpelling(w.word)), answer: w.word, tries: attempts.length, done: true };
  }
  const text = String(given ?? "").trim();
  attempts.push(text);
  progress.attempts[i] = attempts;
  const correct = normSpelling(text) === normSpelling(w.word);
  return { correct, answer: w.word, tries: attempts.length, done: correct || attempts.length >= MAX_TRIES };
}

export function buildSpellingResult(set, progress, felt, today, nowIso) {
  const words = set.words.map((w, i) => {
    const attempts = progress.attempts[i] || [];
    return {
      word: w.word, kind: w.kind || "new", attempts,
      firstTry: normSpelling(attempts[0]) === normSpelling(w.word),
      gotIt: attempts.some((a) => normSpelling(a) === normSpelling(w.word)),
    };
  });
  return {
    date: set.date, unit: set.unit || null,
    score: words.filter((w) => w.firstTry).length, total: words.length,
    words, felt: felt || null, completedAt: nowIso,
    source: "app", late: set.date !== today,
  };
}
