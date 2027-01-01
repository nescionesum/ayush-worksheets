// The Kids' Tech and Science Times, the daily paper that also goes to the
// Kindle. Ayush reads each story in the app; when he reaches the end and has
// spent long enough on it, one question about the story appears. Answering it
// marks the story read. Only the first answer counts.
// Not part of the streak or the day colours.
//
// Set file  data/news/sets/YYYY-MM-DD.json   (written by the 3 AM newspaper task)
//   {date, title, shorter, note,
//    stories: [{n, headline, deck, desk, paragraphs: [..],
//               question: {prompt, choices: [3 or 4], answer: 0-based index, why}}],
//    wordLab: [{word, meaning}], thinkingQuestion, references: [{n, title, source, url}]}
// Result    data/news/results/YYYY-MM-DD.json  (written by the Worker after each answer)
//   {date, title, source: "app", total, read, right,
//    stories: [{n, headline, read, given, correct, answeredAt, seconds, late}], updatedAt}
// Read aloud data/news/aloud/YYYY-MM-DD.json    (written by the Worker, Android app only)
//   {date, source: "app", updatedAt,
//    stories: [{n, headline, readings: [{id, finished, wordsTotal, wordsRead, seconds, wpm,
//               missed: [{word, heard: [..]}], fixed: [{word, heard: [..]}], late}]}]}
//   id is when that reading started. missed: still pink at the end. fixed: wrong
//   at first, then read right. heard: what the speech model wrote each time, "" = nothing.
//   seconds: sound of him reading, with retries, without long pauses.

export const NEWS = "news";

export function wordCount(story) {
  return (story.paragraphs || []).join(" ").split(/\s+/).filter(Boolean).length;
}

// Time on the page before the question appears: about 0.2 s a word,
// so a 250-word story needs 50 seconds. Never under 30 or over 90.
export function minSeconds(story) {
  return Math.max(30, Math.min(90, Math.round(wordCount(story) * 0.2)));
}

// The server allows a few seconds of slack for the phone's clock and network.
export const SLACK_SECONDS = 5;

export function emptyProgress(set) {
  return { stories: set.stories.map(() => ({ openedAt: null, answeredAt: null, given: null, correct: null, seconds: null, late: null })) };
}

// If the half-day memory (KV) is gone, rebuild it from the result file.
export function progressFromResult(set, result) {
  const p = emptyProgress(set);
  for (const s of (result && result.stories) || []) {
    const i = s.n - 1;
    if (!p.stories[i] || !s.read) continue;
    p.stories[i] = { openedAt: s.answeredAt, answeredAt: s.answeredAt, given: s.given, correct: s.correct, seconds: s.seconds ?? null, late: !!s.late };
  }
  return p;
}

export function buildNewsResult(set, progress, nowIso) {
  const stories = set.stories.map((st, i) => {
    const p = progress.stories[i] || {};
    const read = p.answeredAt != null;
    return {
      n: i + 1, headline: st.headline, read,
      given: read ? p.given : null, correct: read ? p.correct : null,
      answeredAt: read ? p.answeredAt : null, seconds: read ? p.seconds : null,
      late: read ? !!p.late : null,
    };
  });
  return {
    date: set.date, title: set.title || "The Kids' Tech and Science Times", source: "app",
    total: stories.length,
    read: stories.filter((s) => s.read).length,
    right: stories.filter((s) => s.correct).length,
    stories, updatedAt: nowIso,
  };
}

// One reading sent by the phone, checked and trimmed. null = not usable.
export function cleanReading(raw, late) {
  const int = (v, max) => (Number.isFinite(v) && v >= 0 ? Math.min(Math.round(v), max) : 0);
  const text = (v) => String(v ?? "").slice(0, 60);
  const list = (v) => (Array.isArray(v) ? v : []).slice(0, 200)
    .map((x) => ({ word: text(x && x.word), heard: (Array.isArray(x && x.heard) ? x.heard : []).slice(0, 5).map(text) }))
    .filter((x) => x.word);
  if (!raw || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(raw.id || "")) return null;
  const wordsTotal = int(raw.wordsTotal, 2000), wordsRead = Math.min(int(raw.wordsRead, 2000), wordsTotal), seconds = int(raw.seconds, 7200);
  if (!wordsTotal || !seconds) return null;
  return {
    id: raw.id, finished: raw.finished === true, wordsTotal, wordsRead, seconds,
    wpm: Math.round(wordsRead / (seconds / 60)), missed: list(raw.missed), fixed: list(raw.fixed), late,
  };
}

// Adds a reading to the day's file. The same id replaces the earlier copy.
export function addReading(set, old, i, reading, nowIso) {
  const stories = ((old && old.stories) || []).filter((s) => s.n !== i + 1);
  const before = ((old && old.stories) || []).find((s) => s.n === i + 1);
  const readings = ((before && before.readings) || []).filter((r) => r.id !== reading.id);
  stories.push({ n: i + 1, headline: set.stories[i].headline, readings: [...readings, reading].sort((a, b) => (a.id < b.id ? -1 : 1)).slice(-10) });
  return { date: set.date, source: "app", stories: stories.sort((a, b) => a.n - b.n), updatedAt: nowIso };
}

// Checks a set file before it is saved. Returns a list of problems (empty = fine).
export function validateNewsSet(set) {
  const errs = [];
  const str = (v) => typeof v === "string" && v.trim().length > 0;
  if (!set || typeof set !== "object") return ["not a JSON object"];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(set.date || "")) errs.push("date must be YYYY-MM-DD");
  if (!str(set.title)) errs.push("title missing");
  if (!Array.isArray(set.stories) || set.stories.length < 1 || set.stories.length > 6) errs.push("stories must be a list of 1 to 6");
  (set.stories || []).forEach((s, i) => {
    const at = `story ${i + 1}`;
    if (s.n !== i + 1) errs.push(`${at}: n must be ${i + 1}`);
    for (const f of ["headline", "deck", "desk"]) if (!str(s[f])) errs.push(`${at}: ${f} missing`);
    if (!Array.isArray(s.paragraphs) || s.paragraphs.length < 2 || !s.paragraphs.every(str)) errs.push(`${at}: paragraphs must be 2 or more non-empty strings`);
    const q = s.question;
    if (!q || typeof q !== "object") { errs.push(`${at}: question missing`); return; }
    if (!str(q.prompt)) errs.push(`${at}: question.prompt missing`);
    if (!Array.isArray(q.choices) || q.choices.length < 3 || q.choices.length > 4 || !q.choices.every(str)) errs.push(`${at}: question.choices must be 3 or 4 non-empty strings`);
    else {
      if (!Number.isInteger(q.answer) || q.answer < 0 || q.answer >= q.choices.length) errs.push(`${at}: question.answer must be a 0-based index into choices`);
      if (new Set(q.choices.map((c) => c.trim().toLowerCase())).size !== q.choices.length) errs.push(`${at}: question.choices repeat`);
      if (q.choices.some((c) => /^[A-D][.)]\s/.test(c))) errs.push(`${at}: do not put letters like "A." in choices`);
    }
    if (!str(q.why)) errs.push(`${at}: question.why missing`);
  });
  if (set.wordLab != null && (!Array.isArray(set.wordLab) || !set.wordLab.every((w) => str(w.word) && str(w.meaning)))) errs.push("wordLab must be a list of {word, meaning}");
  if (set.references != null && (!Array.isArray(set.references) || !set.references.every((r) => str(r.title)))) errs.push("references must be a list of {n, title, source, url}");
  return errs;
}
