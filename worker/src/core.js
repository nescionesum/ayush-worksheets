// The API. Storage is passed in, so the same code runs on Cloudflare
// (GitHub + KV) and on a laptop for testing (plain files).
//
// store interface:
//   listDates(subject, kind)            -> ["YYYY-MM-DD", ...]   kind: "sets" | "results"
//   getJson(subject, kind, date)        -> object | null
//   putJson(subject, kind, date, obj)   -> void
//   progressGet(key) / progressPut(key, obj) / progressDel(key)

import { todayET, minutesNowET, isEditable, weekClosed, mondayOf, addDays, CUTOFF_HOUR, CUTOFF_MINUTE } from "./time.js";
import { grade, reveal, stripQuestion, buildResult, gradeNews, newsReveal, stripNewsQuestion } from "./grade.js";
import { checkSpelling, buildSpellingResult, wordDone } from "./spelling.js";
import { pickRandomOld, RANDOM_SIZE } from "./srs.js";
import { rareWords } from "./rare.js";
import { NEWS, minSeconds, wordCount, SLACK_SECONDS, emptyProgress, progressFromResult, buildNewsResult, cleanReading, addReading } from "./news.js";

// English and Math decide the day colour and the streak. Spelling is separate.
export const SUBJECTS = ["english", "math"];
export const ALL_SUBJECTS = ["english", "math", "spelling"];
const HISTORY_WEEKS = 26;

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || "");

// ---------- calendar and streak ----------

// Day state from what was offered and what was finished.
//   done:   every offered subject finished          (blue)
//   half:   one of two finished                     (half blue, half orange)
//   missed: offered, none finished                  (orange)
//   none:   nothing was offered that day            (grey)
//   future: after today                             (empty)
export function dayState(offered, done) {
  const off = SUBJECTS.filter((s) => offered[s]);
  if (!off.length) return "none";
  const fin = off.filter((s) => done[s]).length;
  if (fin === off.length) return "done";
  return fin === 0 ? "missed" : "half";
}

// Streak rules agreed with V and Ayush:
// - a fully done day adds one
// - an unfinished day in the open week does not break it yet (recoverable)
// - once the Sunday 7:52 PM cutoff passes, any unfinished day in that week breaks it
// - days with nothing offered are skipped
// - today counts only once done
export function computeStreak(days, now) {
  let run = 0, longest = 0, startedOn = null, atRisk = 0;
  for (const d of days) {
    if (d.state === "future" || d.state === "none") continue;
    if (d.state === "done") {
      if (run === 0) startedOn = d.date;
      run += 1;
      longest = Math.max(longest, run);
      continue;
    }
    if (isEditable(d.date, now)) {
      if (d.date !== todayET(now)) atRisk += 1;
      continue;
    }
    run = 0;
    startedOn = null;
  }
  return { current: run, longest, startedOn, atRisk };
}

async function buildStatus(store, now) {
  const today = todayET(now);
  const lists = {};
  for (const s of ALL_SUBJECTS) {
    const [sets, results] = await Promise.all([store.listDates(s, "sets"), store.listDates(s, "results")]);
    lists[s] = { sets: new Set(sets), results: new Set(results) };
  }
  const newsSets = new Set(await store.listDates(NEWS, "sets"));
  const allSetDates = SUBJECTS.flatMap((s) => [...lists[s].sets]).sort();
  const thisMonday = mondayOf(today);
  let start = addDays(thisMonday, -7 * (HISTORY_WEEKS - 1));
  if (allSetDates.length && allSetDates[0] > start) start = mondayOf(allSetDates[0]);
  const end = addDays(thisMonday, 6);

  const days = [];
  for (let d = start; d <= end; d = addDays(d, 1)) {
    if (d > today) { days.push({ date: d, state: "future" }); continue; }
    const offered = {}, done = {};
    for (const s of ALL_SUBJECTS) {
      offered[s] = lists[s].sets.has(d);
      done[s] = lists[s].results.has(d);
    }
    offered.news = newsSets.has(d);
    days.push({ date: d, state: dayState(offered, done), offered, done, editable: isEditable(d, now) });
  }
  const pad = (n) => String(n).padStart(2, "0");
  return {
    today,
    weekStart: thisMonday,
    weekClosed: weekClosed(now),
    cutoff: `Sunday ${CUTOFF_HOUR > 12 ? CUTOFF_HOUR - 12 : CUTOFF_HOUR}:${pad(CUTOFF_MINUTE)} PM`,
    days,
    streak: computeStreak(days, now),
  };
}

// ---------- one worksheet ----------

async function loadSet(store, subject, date) {
  const set = await store.getJson(subject, "sets", date);
  if (!set) throw new HttpError(404, "No worksheet for that day.");
  return set;
}

async function getSheet(store, subject, date, now) {
  if (subject === "spelling") return getSpelling(store, date, now);
  const set = await loadSet(store, subject, date);
  const result = await store.getJson(subject, "results", date);
  const key = `${subject}:${date}`;
  const progress = result ? null : await store.progressGet(key);
  const editable = !result && isEditable(date, now);
  const n = set.questions.length;

  let responses = new Array(n).fill(null);
  if (result) {
    responses = subject === "english"
      ? result.answers.map((a, i) => (a == null ? null : { given: a, correct: a === set.questions[i].answer }))
      : result.responses.map((r) => ({ given: r.given, correct: r.correct }));
  } else if (progress) {
    responses = progress.responses.map((r) => (r ? { given: r.given, correct: r.correct } : null));
  }

  // Answers are only sent for questions already answered, or when the sheet
  // can no longer be worked on (finished, or a closed week).
  const reveals = {};
  set.questions.forEach((q, i) => {
    if (responses[i] || !editable) reveals[i] = reveal(subject, q);
  });

  const pub = { ...set, questions: set.questions.map((q) => stripQuestion(subject, q)) };
  return {
    subject, date, editable, completed: !!result,
    set: pub, responses, reveals,
    result: result ? { score: result.score, total: result.total, leapRight: result.leapRight, leapTotal: result.leapTotal, perSkill: result.perSkill, felt: result.felt } : null,
  };
}

async function check(store, subject, date, body, now) {
  if (!isEditable(date, now)) throw new HttpError(409, "This day is closed.");
  if (await store.getJson(subject, "results", date)) throw new HttpError(409, "Already finished.");
  const set = await loadSet(store, subject, date);
  if (subject === "spelling") {
    const key = `spelling:${date}`;
    const progress = (await store.progressGet(key)) || { attempts: set.words.map(() => []) };
    const r = checkSpelling(set, progress, body.n, body.given);
    if (r.error) throw new HttpError(400, r.error);
    if (!r.repeat) await store.progressPut(key, progress);
    return r;
  }
  const i = Number(body.n) - 1;
  const q = set.questions[i];
  if (!q) throw new HttpError(400, "No such question.");
  const key = `${subject}:${date}`;
  const progress = (await store.progressGet(key)) || { responses: new Array(set.questions.length).fill(null) };
  if (progress.responses[i]) {
    // First attempt only. Send back what was already recorded.
    return { correct: progress.responses[i].correct, given: progress.responses[i].given, reveal: reveal(subject, q), repeat: true };
  }
  const g = grade(subject, q, body.given);
  progress.responses[i] = g.stored;
  await store.progressPut(key, progress);
  return { correct: g.correct, given: g.stored.given, reveal: g.reveal };
}

async function finish(store, subject, date, body, now) {
  if (!isEditable(date, now)) throw new HttpError(409, "This day is closed.");
  if (await store.getJson(subject, "results", date)) throw new HttpError(409, "Already finished.");
  const set = await loadSet(store, subject, date);
  const key = `${subject}:${date}`;
  const progress = await store.progressGet(key);
  const felt0 = ["hard", "right", "easy"].includes(body.felt) ? body.felt : null;
  if (subject === "spelling") {
    if (!progress || set.words.some((w, i) => !wordDone(w.word, progress.attempts[i]))) throw new HttpError(400, "Finish every word first.");
    const result = buildSpellingResult(set, progress, felt0, todayET(now), now.toISOString());
    await store.putJson(subject, "results", date, result);
    await store.progressDel(key);
    return { result };
  }
  if (!progress || progress.responses.some((r) => !r)) throw new HttpError(400, "Answer every question first.");
  const felt = ["hard", "right", "easy"].includes(body.felt) ? body.felt : null;
  const result = buildResult(subject, set, progress.responses, felt, todayET(now), now.toISOString());
  await store.putJson(subject, "results", date, result);
  await store.progressDel(key);
  return { result };
}

async function getSpelling(store, date, now) {
  const set = await loadSet(store, "spelling", date);
  const result = await store.getJson("spelling", "results", date);
  const progress = result ? null : await store.progressGet(`spelling:${date}`);
  const attempts = result ? result.words.map((w) => w.attempts) : (progress ? progress.attempts : set.words.map(() => []));
  return {
    subject: "spelling", date, editable: !result && isEditable(date, now), completed: !!result,
    set, attempts,
    result: result ? { score: result.score, total: result.total, felt: result.felt } : null,
  };
}

// ---------- random review of old spelling words ----------
// Extra practice he starts himself from the home screen. Not tied to a day,
// never closes, and does not count for the streak or the day colours.
// Words come from data/spelling/meta/srs.json (written each morning by the
// daily task). A miss here sends the word back to the 1-day gap; a right
// answer does not move it forward early (see srs.js).
// Result file: data/spelling/practice/<id>.json, with mode "random".

const OPEN_KEY = "practice:open";
const isPracticeId = (s) => /^\d{4}-\d{2}-\d{2}-\d{6}$/.test(s || "");

function newPracticeId(now) {
  const m = minutesNowET(now);
  const pad = (n) => String(n).padStart(2, "0");
  return `${todayET(now)}-${pad(Math.floor(m / 60))}${pad(m % 60)}${pad(now.getUTCSeconds())}`;
}

async function startPractice(store, now, rand) {
  const openId = await store.progressGet(OPEN_KEY);
  if (openId && openId.id && (await store.progressGet(`practice:${openId.id}`))) return { id: openId.id, resumed: true };
  const meta = await store.getJson("spelling", "meta", "srs");
  const picked = meta ? pickRandomOld(meta.words || [], todayET(now), RANDOM_SIZE, rand) : [];
  if (!picked.length) throw new HttpError(404, "No old words to review yet.");
  let id = newPracticeId(now);
  for (let k = 1; (await store.getJson("spelling", "practice", id)) || (await store.progressGet(`practice:${id}`)); k++) {
    id = newPracticeId(new Date(now.getTime() + k * 1000));
  }
  const set = {
    date: todayET(now), id, mode: "random", unit: "Random review of old words",
    words: picked.map((w) => ({ word: w.word, sentence: w.sentence, kind: "review" })),
  };
  await store.progressPut(`practice:${id}`, { set, attempts: set.words.map(() => []) });
  await store.progressPut(OPEN_KEY, { id });
  return { id, resumed: false };
}

async function loadPractice(store, id) {
  const result = await store.getJson("spelling", "practice", id);
  const progress = result ? null : await store.progressGet(`practice:${id}`);
  if (!result && !progress) throw new HttpError(404, "That review is gone. Start a new one.");
  return { result, progress };
}

async function getPractice(store, id) {
  const { result, progress } = await loadPractice(store, id);
  const set = result
    ? { date: result.date, id, mode: "random", unit: result.unit, words: result.words.map((w) => ({ word: w.word, sentence: w.sentence || "", kind: "review" })) }
    : progress.set;
  return {
    subject: "spelling", mode: "random", id, date: set.date,
    editable: !result, completed: !!result, set,
    attempts: result ? result.words.map((w) => w.attempts) : progress.attempts,
    result: result ? { score: result.score, total: result.total, felt: result.felt } : null,
  };
}

async function checkPractice(store, id, body) {
  const { result, progress } = await loadPractice(store, id);
  if (result) throw new HttpError(409, "Already finished.");
  const r = checkSpelling(progress.set, progress, body.n, body.given);
  if (r.error) throw new HttpError(400, r.error);
  if (!r.repeat) await store.progressPut(`practice:${id}`, progress);
  return r;
}

async function finishPractice(store, id, body, now) {
  const { result: done, progress } = await loadPractice(store, id);
  if (done) throw new HttpError(409, "Already finished.");
  const set = progress.set;
  if (set.words.some((w, i) => !wordDone(w.word, progress.attempts[i]))) throw new HttpError(400, "Finish every word first.");
  const felt = ["hard", "right", "easy"].includes(body.felt) ? body.felt : null;
  const base = buildSpellingResult(set, progress, felt, todayET(now), now.toISOString());
  const result = {
    ...base, id, mode: "random",
    words: base.words.map((w, i) => ({ ...w, sentence: set.words[i].sentence })),
  };
  delete result.late;
  await store.putJson("spelling", "practice", id, result);
  await store.progressDel(`practice:${id}`);
  const open = await store.progressGet(OPEN_KEY);
  if (open && open.id === id) await store.progressDel(OPEN_KEY);
  return { result };
}

// ---------- Kids Tech Times ----------
// One question per story, shown once he has scrolled to the end and spent
// minSeconds on it. The answer marks the story read. Only the first answer
// counts. The result file is rewritten after every answer, so the Sunday
// email sees partial days too.

async function loadNews(store, date) {
  const set = await store.getJson(NEWS, "sets", date);
  if (!set || !Array.isArray(set.stories)) throw new HttpError(404, "No paper for that day.");
  const result = await store.getJson(NEWS, "results", date);
  const progress = (await store.progressGet(`news:${date}`)) || (result ? progressFromResult(set, result) : emptyProgress(set));
  return { set, result, progress };
}

async function getNews(store, date, now) {
  const { set, progress } = await loadNews(store, date);
  const editable = isEditable(date, now);
  const stories = set.stories.map((st, i) => {
    const p = progress.stories[i] || {};
    const read = p.answeredAt != null;
    const q = st.question;
    return {
      n: i + 1, headline: st.headline, deck: st.deck, desk: st.desk, paragraphs: st.paragraphs, rare: rareWords(st),
      words: wordCount(st), minSeconds: minSeconds(st),
      question: q ? stripNewsQuestion(q) : null,
      opened: p.openedAt != null, read,
      given: read ? p.given : null, correct: read ? p.correct : null,
      // the answer only once he has answered, or the week is closed
      reveal: q && (read || !editable) ? newsReveal(q) : null,
    };
  });
  return {
    date, editable, title: set.title, shorter: !!set.shorter, note: set.note || "",
    stories, wordLab: set.wordLab || [], thinkingQuestion: set.thinkingQuestion || "",
    references: (set.references || []).map((r) => ({ n: r.n, title: r.title, source: r.source || "" })),
    read: stories.filter((s) => s.read).length, right: stories.filter((s) => s.correct).length, total: stories.length,
  };
}

function storyIndex(set, n) {
  const i = Number(n) - 1;
  if (!set.stories[i]) throw new HttpError(400, "No such story.");
  return i;
}

async function openNews(store, date, body, now) {
  if (!isEditable(date, now)) return { ok: true, closed: true };
  const { set, progress } = await loadNews(store, date);
  const i = storyIndex(set, body.n);
  if (!progress.stories[i].openedAt) {
    progress.stories[i].openedAt = now.toISOString();
    await store.progressPut(`news:${date}`, progress);
  }
  return { ok: true };
}

async function answerNews(store, date, body, now) {
  if (!isEditable(date, now)) throw new HttpError(409, "This week is closed.");
  const { set, progress } = await loadNews(store, date);
  const i = storyIndex(set, body.n);
  const st = set.stories[i], p = progress.stories[i], q = st.question;
  if (!q) throw new HttpError(400, "This story has no question.");
  if (p.answeredAt) return { correct: p.correct, given: p.given, reveal: newsReveal(q), repeat: true };
  const opened = p.openedAt ? Date.parse(p.openedAt) : null;
  if (opened == null || (now.getTime() - opened) / 1000 < minSeconds(st) - SLACK_SECONDS) {
    throw new HttpError(409, "Finish reading the story first.");
  }
  const g = gradeNews(q, body.given);
  const secs = Number(body.seconds);
  Object.assign(p, {
    answeredAt: now.toISOString(), given: g.stored.given, correct: g.correct,
    seconds: Number.isFinite(secs) && secs >= 0 ? Math.min(Math.round(secs), 3600) : null,
    late: date !== todayET(now),
  });
  await store.progressPut(`news:${date}`, progress);
  await store.putJson(NEWS, "results", date, buildNewsResult(set, progress, now.toISOString()));
  return { correct: g.correct, given: g.stored.given, reveal: g.reveal };
}

// Read aloud: missed words and speed, for the Sunday email. Does not mark the
// story read and never touches his question answers.
async function saveAloud(store, date, body, now) {
  if (!isEditable(date, now)) return { ok: true, closed: true };
  const set = await store.getJson(NEWS, "sets", date);
  if (!set || !Array.isArray(set.stories)) throw new HttpError(404, "No paper for that day.");
  const i = storyIndex(set, body.n);
  const reading = cleanReading(body.reading, date !== todayET(now));
  if (!reading) throw new HttpError(400, "That reading could not be saved.");
  await store.putJson(NEWS, "aloud", date, addReading(set, await store.getJson(NEWS, "aloud", date), i, reading, now.toISOString()));
  return { ok: true };
}

// ---------- router ----------

export async function handleApi(request, store, now = new Date(), rand = Math.random) {
  const url = new URL(request.url);
  const parts = url.pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean);
  try {
    if (request.method === "GET" && parts[0] === "status") {
      return json(await buildStatus(store, now));
    }
    if (parts[0] === "practice") {
      if (request.method === "POST" && parts[1] === "start" && parts.length === 2) return json(await startPractice(store, now, rand));
      const id = parts[1];
      if (!isPracticeId(id)) throw new HttpError(404, "Not found.");
      if (request.method === "GET" && parts.length === 2) return json(await getPractice(store, id));
      if (request.method === "POST" && parts[2] === "check") return json(await checkPractice(store, id, await request.json()));
      if (request.method === "POST" && parts[2] === "finish") return json(await finishPractice(store, id, await request.json(), now));
      throw new HttpError(404, "Not found.");
    }
    if (parts[0] === NEWS) {
      const date = parts[1];
      if (!isDate(date)) throw new HttpError(404, "Not found.");
      if (request.method === "GET" && parts.length === 2) return json(await getNews(store, date, now));
      if (request.method === "POST" && parts[2] === "open") return json(await openNews(store, date, await request.json(), now));
      if (request.method === "POST" && parts[2] === "answer") return json(await answerNews(store, date, await request.json(), now));
      if (request.method === "POST" && parts[2] === "aloud") return json(await saveAloud(store, date, await request.json(), now));
      throw new HttpError(404, "Not found.");
    }
    const [action, subject, date] = parts;
    if (!ALL_SUBJECTS.includes(subject) || !isDate(date)) throw new HttpError(404, "Not found.");
    if (request.method === "GET" && action === "sheet") return json(await getSheet(store, subject, date, now));
    if (request.method === "POST" && action === "check") return json(await check(store, subject, date, await request.json(), now));
    if (request.method === "POST" && action === "finish") return json(await finish(store, subject, date, await request.json(), now));
    throw new HttpError(404, "Not found.");
  } catch (e) {
    const status = e.status || 500;
    return json({ error: status === 500 ? "Server error." : e.message, detail: status === 500 ? String(e) : undefined }, status);
  }
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}
