// Finds the rare words in a story ("thaumatin"). The speech model does not know
// them and writes something close, so Read aloud judges them loosely, like names.
// A rare word has 6 letters or more and is not on the everyday list.

import { prepareStory } from "../../app/js/matcher.js";
import { COMMON } from "./common-words.js";

// The list is one long sorted string, so a word is found by halving it. Turning
// it into a Set would cost too much time on every start of the Worker.
export function isCommon(w) {
  let lo = 0, hi = COMMON.length - 1; // both sit on a line break
  while (hi - lo > 1) {
    let mid = COMMON.lastIndexOf("\n", (lo + hi) >> 1);
    if (mid <= lo) mid = COMMON.indexOf("\n", lo + 1);
    if (mid >= hi) mid = lo;
    const end = COMMON.indexOf("\n", mid + 1), x = COMMON.slice(mid + 1, end);
    if (x === w) return true;
    if (x < w) lo = end; else if (mid === lo) return false; else hi = mid;
    if (lo >= hi) return false;
  }
  return false;
}
const DAYS = new Set("monday tuesday wednesday thursday friday saturday sunday january february august september october november december".split(" "));

export function rareWords(story) {
  const out = new Set();
  for (const w of prepareStory(story.paragraphs || [])) {
    if (w.kind !== "word" || w.norm.length < 6 || DAYS.has(w.norm)) continue;
    // "see-through" is two everyday words; "robot's" is "robot"
    const parts = w.text.toLowerCase().replace(/['\u2019]s\b/, "").split(/[-\u2010-\u2015/]/).map((p) => p.replace(/[^a-z]/g, ""));
    if (parts.some((p) => p.length >= 6 && !isCommon(p))) out.add(w.norm);
  }
  return [...out];
}
