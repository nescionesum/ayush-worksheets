// Answer checking. Runs on the server so the answers never reach the phone
// before he has answered. Ported from the Morning English and Morning Math
// pages so results are scored exactly as before.

const LETTERS = "ABCD";

// ---------- English ----------
export function gradeEnglish(q, given) {
  const choice = Number(given);
  const correct = choice === q.answer;
  return {
    stored: { given: choice, correct },
    reveal: englishReveal(q),
    correct,
  };
}

export function englishReveal(q) {
  return { answer: q.answer, answerText: `${LETTERS[q.answer]}, ${q.choices[q.answer]}`, why: q.why };
}

// ---------- Math ----------
function parseValue(s) {
  if (s == null) return null;
  const t = String(s).replace(/,/g, "").replace(/\s+/g, " ").trim();
  let m;
  if (/^-?\d+(\.\d+)?$/.test(t)) return parseFloat(t);
  if ((m = t.match(/^(\d+)\s*\/\s*(\d+)$/))) return +m[2] === 0 ? null : +m[1] / +m[2];
  if ((m = t.match(/^(\d+) (\d+)\s*\/\s*(\d+)$/))) return +m[3] === 0 ? null : +m[1] + +m[2] / +m[3];
  return null;
}
function norm(s) {
  return String(s).replace(/,/g, "").replace(/\s+/g, " ").trim().toLowerCase();
}
function sameValue(given, target, exact) {
  if (exact) return norm(given) === norm(target);
  const a = parseValue(given), b = parseValue(target);
  if (a != null && b != null) return Math.abs(a - b) < 1e-9;
  return norm(given) === norm(target);
}
function matchTrap(q, given) {
  for (const t of q.traps || []) if (sameValue(given, t.value, false)) return t.tag;
  return null;
}

export function mathAnswerText(q) {
  if (q.type === "mc") return `${LETTERS[q.answer]}, ${q.choices[q.answer]}`;
  if (q.type === "qr") return `${q.answer.q} remainder ${q.answer.r}`;
  return q.accept[0] + (q.unit ? " " + q.unit : "");
}

export function mathReveal(q) {
  const r = { answerText: mathAnswerText(q), why: q.why };
  if (q.type === "mc") r.answer = q.answer;
  return r;
}

export function gradeMath(q, given) {
  let stored;
  if (q.type === "mc") {
    const choice = Number(given);
    const ok = choice === q.answer;
    stored = { given: choice, correct: ok, errorTag: ok ? null : ((q.choiceTags && q.choiceTags[choice]) || "other") };
  } else if (q.type === "qr") {
    const g = given || {};
    const okq = sameValue(g.q, q.answer.q, false), okr = sameValue(g.r, q.answer.r, false);
    const ok = okq && okr;
    const text = `${g.q} R ${g.r}`;
    stored = { given: text, correct: ok, errorTag: ok ? null : (matchTrap(q, text) || (okq ? "remainder wrong" : "other")) };
  } else {
    const text = String(given ?? "").trim();
    const ok = (q.accept || []).some((a) => sameValue(text, a, !!q.exact));
    stored = { given: text, correct: ok, errorTag: ok ? null : (matchTrap(q, text) || "other") };
  }
  return { stored, reveal: mathReveal(q), correct: stored.correct };
}

// ---------- Kids Tech Times (one question per story) ----------
export function newsReveal(q) {
  return { answer: q.answer, answerText: `${LETTERS[q.answer]}, ${q.choices[q.answer]}`, why: q.why };
}
export function gradeNews(q, given) {
  const choice = Number(given);
  const correct = Number.isInteger(choice) && choice === q.answer;
  return { stored: { given: choice, correct }, reveal: newsReveal(q), correct };
}
// The question as the phone may see it before answering.
export function stripNewsQuestion(q) {
  return { prompt: q.prompt, choices: q.choices };
}

// ---------- shared ----------
export function grade(subject, q, given) {
  return subject === "english" ? gradeEnglish(q, given) : gradeMath(q, given);
}
export function reveal(subject, q) {
  return subject === "english" ? englishReveal(q) : mathReveal(q);
}

// What the phone may see before answering.
export function stripQuestion(subject, q) {
  const c = { ...q };
  delete c.answer;
  delete c.why;
  if (subject === "math") {
    delete c.accept;
    delete c.traps;
    delete c.choiceTags;
  }
  return c;
}

// Result documents keep the exact shape the 5 AM tasks and the Sunday email
// already read, plus "source" and "late".
export function buildResult(subject, set, responses, felt, today, nowIso) {
  if (subject === "english") {
    const perSkill = {};
    let score = 0;
    set.questions.forEach((q, i) => {
      const s = q.skill || "grammar";
      perSkill[s] ||= { right: 0, total: 0 };
      perSkill[s].total += 1;
      if (responses[i].correct) { perSkill[s].right += 1; score += 1; }
    });
    return {
      date: set.date, score, total: set.questions.length,
      level: set.level ?? null,
      answers: responses.map((r) => r.given),
      perSkill, felt: felt || null, completedAt: nowIso,
      source: "app", late: set.date !== today,
    };
  }
  const perSkill = {};
  let score = 0, total = 0, leapRight = 0, leapTotal = 0;
  set.questions.forEach((q, i) => {
    const r = responses[i];
    perSkill[q.skill] ||= { right: 0, total: 0, kind: q.kind, title: q.skillTitle || q.skill };
    perSkill[q.skill].total += 1;
    if (r.correct) perSkill[q.skill].right += 1;
    if (q.kind === "leap") { leapTotal += 1; if (r.correct) leapRight += 1; }
    else { total += 1; if (r.correct) score += 1; }
  });
  return {
    date: set.date, score, total, leapRight, leapTotal, perSkill,
    responses: set.questions.map((q, i) => ({
      n: i + 1, skill: q.skill, kind: q.kind, type: q.type,
      given: responses[i].given, correct: responses[i].correct, errorTag: responses[i].errorTag || null,
    })),
    felt: felt || null, completedAt: nowIso,
    source: "app", late: set.date !== today,
  };
}
