import { test } from "node:test";
import assert from "node:assert/strict";
import { isEditable, todayET, mondayOf, weekClosed } from "../worker/src/time.js";
import { computeStreak, dayState } from "../worker/src/core.js";
import { gradeMath, gradeEnglish, stripQuestion } from "../worker/src/grade.js";

// Sunday Dec 6 2026. EST is UTC-5.
const sunAfternoon = new Date("2026-12-06T18:00:00-05:00");
const sunAfterCutoff = new Date("2026-12-06T19:53:00-05:00");
const monMorning = new Date("2026-12-07T06:00:00-05:00");

test("dates use New York time", () => {
  assert.equal(todayET(new Date("2026-12-07T03:00:00Z")), "2026-12-06");
  assert.equal(mondayOf("2026-12-06"), "2026-11-30");
  assert.equal(mondayOf("2026-11-30"), "2026-11-30");
});

test("week stays open until Sunday 7:52 PM", () => {
  assert.equal(isEditable("2026-12-02", sunAfternoon), true);
  assert.equal(isEditable("2026-11-29", sunAfternoon), false);
  assert.equal(weekClosed(sunAfterCutoff), true);
  assert.equal(isEditable("2026-12-06", sunAfterCutoff), false);
  assert.equal(isEditable("2026-12-07", monMorning), true);
  assert.equal(isEditable("2026-12-08", monMorning), false);
});

test("day colours", () => {
  assert.equal(dayState({ english: true, math: true }, { english: true, math: true }), "done");
  assert.equal(dayState({ english: true, math: true }, { english: true, math: false }), "half");
  assert.equal(dayState({ english: true, math: true }, {}), "missed");
  assert.equal(dayState({ english: true, math: false }, { english: true }), "done");
  assert.equal(dayState({}, {}), "none");
});

test("open-week misses do not break the streak, closed ones do", () => {
  const days = [
    { date: "2026-11-27", state: "done" }, { date: "2026-11-28", state: "done" }, { date: "2026-11-29", state: "done" },
    { date: "2026-11-30", state: "done" }, { date: "2026-12-01", state: "done" }, { date: "2026-12-02", state: "missed" },
    { date: "2026-12-03", state: "missed" }, { date: "2026-12-04", state: "done" }, { date: "2026-12-05", state: "half" },
    { date: "2026-12-06", state: "done" },
  ];
  const open = computeStreak(days, sunAfternoon);
  assert.equal(open.current, 7);
  assert.equal(open.atRisk, 3);
  assert.equal(open.startedOn, "2026-11-27");
  const closed = computeStreak(days, sunAfterCutoff);
  assert.equal(closed.current, 1);
  assert.equal(closed.longest, 5);
  assert.equal(closed.atRisk, 0);
});

test("math grading matches the old page", () => {
  const q = { type: "numeric", accept: ["8,425"], traps: [{ value: "7,315", tag: "forgot to regroup" }], why: "x" };
  assert.equal(gradeMath(q, "8425").correct, true);
  assert.equal(gradeMath(q, " 8,425 ").correct, true);
  assert.equal(gradeMath(q, "7315").stored.errorTag, "forgot to regroup");
  assert.equal(gradeMath(q, "1").stored.errorTag, "other");
  const frac = { type: "numeric", accept: ["2 1/4"], why: "" };
  assert.equal(gradeMath(frac, "9/4").correct, true);
  const qr = { type: "qr", answer: { q: 7, r: 2 }, traps: [], why: "" };
  assert.equal(gradeMath(qr, { q: "7", r: "2" }).correct, true);
  assert.equal(gradeMath(qr, { q: "7", r: "3" }).stored.errorTag, "remainder wrong");
});

test("english grading and no answers leak", () => {
  const q = { answer: 2, choices: ["a", "b", "c", "d"], why: "because" };
  assert.equal(gradeEnglish(q, 2).correct, true);
  assert.equal(gradeEnglish(q, 1).correct, false);
  const s = stripQuestion("english", q);
  assert.equal("answer" in s || "why" in s, false);
  const m = stripQuestion("math", { accept: ["1"], traps: [], choiceTags: {}, answer: 1, why: "w", prompt: "p" });
  assert.deepEqual(Object.keys(m), ["prompt"]);
});

import { checkSpelling, buildSpellingResult, wordDone } from "../worker/src/spelling.js";

test("spelling: misses come back, max 3 tries, score counts first tries", () => {
  const set = { date: "2026-12-07", words: [{ word: "pattern" }, { word: "error" }] };
  const prog = { attempts: [[], []] };
  assert.equal(checkSpelling(set, prog, 1, "Pattern ").correct, true);
  let r = checkSpelling(set, prog, 2, "eror");
  assert.equal(r.correct, false); assert.equal(r.done, false);
  r = checkSpelling(set, prog, 2, "errer");
  assert.equal(r.done, false);
  r = checkSpelling(set, prog, 2, "erorr");
  assert.equal(r.done, true); assert.equal(r.tries, 3);
  assert.equal(checkSpelling(set, prog, 2, "error").repeat, true);
  assert.equal(wordDone("error", prog.attempts[1]), true);
  const res = buildSpellingResult(set, prog, null, "2026-12-07", "x");
  assert.equal(res.score, 1); assert.equal(res.total, 2); assert.equal(res.words[1].gotIt, false);
});
