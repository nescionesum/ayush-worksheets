// Follows along while someone reads a story aloud.
//
// Plain logic with no screen and no microphone, so it can be tested on a
// computer (npm test). The speech model turns sound into text; this file lines
// that text up with the story and decides which words were read.
//
// Rules:
//  - Words are judged in order. The first word that was skipped or said wrong
//    stops the reader there, even if the words after it were right.
//  - Names and numbers are judged loosely, because the speech model often
//    spells names its own way and writes numbers several ways. A name still has
//    to sound roughly right: "Je, je" is not "Jezero".
//  - A missing or swapped "a", "an" or "the" does not stop the reader once the
//    next word is right. The model mixes those up by itself too often.
//  - "It's" and "it is" count as the same, and so do other short forms.

const FILLERS = new Set(["um", "umm", "uh", "uhh", "er", "erm", "hmm", "hm", "mm", "mhm", "ah"]);
const ARTICLES = new Set(["a", "an", "the"]);
const SMALL = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const NUMBER_WORDS = new Set([...SMALL,
  "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen",
  "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety",
  "hundred", "thousand", "million", "billion", "trillion", "half", "oh", "percent", "dollars",
  "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth",
  "eleventh", "twelfth", "thirteenth", "fourteenth", "fifteenth", "sixteenth", "seventeenth",
  "eighteenth", "nineteenth", "twentieth", "thirtieth"]);
const NUMBER_GLUE = new Set(["and", "point", "a"]);

// Words that sound the same, so the model's choice of spelling means nothing.
const SAME_SOUND = [
  "to too two 2", "for four fore 4", "one won 1", "eight ate 8", "there their theyre", "your youre", "its it's",
  "sea see", "right write", "know no", "knew new", "hear here", "by buy bye", "be bee", "our hour", "whole hole",
  "through threw", "weather whether", "where wear ware", "which witch", "would wood", "son sun", "some sum",
  "piece peace", "plane plain", "made maid", "meet meat", "week weak", "wait weight", "way weigh", "road rode rowed",
  "blue blew", "red read", "so sew", "tail tale", "sail sale", "great grate", "break brake", "steel steal", "heal heel",
  "flour flower", "night knight", "not knot", "pair pear", "past passed", "led lead", "site sight cite", "cell sell",
  "cent sent scent", "scene seen", "rays raise", "rose rows", "ok okay", "gray grey", "meter metre", "meters metres",
  "color colour", "center centre", "mr mister", "dr doctor", "vs versus", "percent %",
];
const SOUND_GROUP = new Map();
SAME_SOUND.forEach((line, i) => line.split(" ").forEach((w) => SOUND_GROUP.set(bare(w) || w, i)));

// lower case, letters and digits only
function bare(s) {
  return String(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "");
}

// "it is" -> "its", "do not" -> "dont". The model writes either one.
const ENDS = {
  is: ["s", "it that he she there here what who where how"], are: ["re", "you we they"],
  not: ["nt", "is are was were do does did have has had could would should"],
  will: ["ll", "i you he she it we they that there"], have: ["ve", "i you we they could would should"],
  am: ["m", "i"],
};
const SHORT = new Map([["can not", "cant"], ["will not", "wont"]]);
for (const [second, [end, firsts]] of Object.entries(ENDS)) for (const f of firsts.split(" ")) SHORT.set(`${f} ${second}`, f + end);

// Rough "how it sounds" spelling, used only to compare two words.
function soundKey(w) {
  return w.replace(/ph/g, "f").replace(/ck|q|c(?![eiyh])/g, "k").replace(/c(?=[eiy])/g, "s").replace(/^kn/, "n")
    .replace(/^wr/, "r").replace(/x/g, "ks").replace(/z/g, "s").replace(/ou|oo|ew/g, "u").replace(/ee|ea|ie|y/g, "i")
    .replace(/(.)\1+/g, "$1");
}

function editDistance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = row;
  }
  return prev[b.length];
}
// 1 = sounds the same, 0 = nothing alike
function alike(a, b) {
  const x = soundKey(a), y = soundKey(b);
  return 1 - editDistance(x, y) / Math.max(x.length, y.length, 1);
}

function sameWord(a, b) {
  if (a === b) return true;
  const i = SMALL.indexOf(a), j = SMALL.indexOf(b);
  if (i >= 0 && b === String(i)) return true;
  if (j >= 0 && a === String(j)) return true;
  const g = SOUND_GROUP.get(a);
  return g !== undefined && g === SOUND_GROUP.get(b);
}

const isNumberish = (w) => /^\d/.test(w) || NUMBER_WORDS.has(w);
const DATE_WORDS = new Set("monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december i im ill ive id".split(" "));

// Splits the story into words. Each gets: text (as printed), para, norm, kind,
// and mark: a "[1]" source mark to show after it. Marks are never read aloud.
// kind is "number", "name" or "word".
export function prepareStory(paragraphs) {
  const words = [];
  paragraphs.forEach((p, para) => {
    let sentenceStart = true;
    // "Gen 3 [1]." becomes "3." with the mark kept aside
    const tidy = p.replace(/\s*((?:\[\d+\])+)([^\s\[]*)/g, "$2\u0001$1");
    for (const piece of tidy.split(/\s+/)) {
      const [text, mark = ""] = piece.split("\u0001");
      const norm = bare(text);
      if (!norm) { // a lone dash or quote mark: show it with the word before
        if (text && words.length && words[words.length - 1].para === para) words[words.length - 1].text += " " + text;
        continue;
      }
      const core = text.replace(/^[^A-Za-z0-9]+/, "");
      const innerCapital = /[A-Za-z][A-Z]/.test(core);
      let kind = "word";
      if (/\d/.test(norm)) kind = "number";
      else if ((innerCapital || (/^[A-Z]/.test(core) && !sentenceStart)) && !DATE_WORDS.has(norm)) kind = "name";
      words.push({ text, para, norm, kind, mark });
      sentenceStart = /[.!?]["'\u201d\u2019)]*$/.test(text);
    }
  });
  // A name that starts a sentence is still a name if it shows up as one elsewhere.
  const names = new Set(words.filter((w) => w.kind === "name").map((w) => w.norm));
  const plain = new Set(words.filter((w) => /^[^A-Za-z0-9]*[a-z]/.test(w.text)).map((w) => w.norm));
  for (const w of words) if (w.kind === "word" && /^[^A-Za-z]*[A-Z]/.test(w.text) && names.has(w.norm) && !plain.has(w.norm)) w.kind = "name";
  return words;
}

export function heardWords(text) {
  return String(text || "").replace(/%/g, " percent ").split(/[\s\-\u2010-\u2015/]+/).map(bare).filter((w) => w && !FILLERS.has(w));
}

// Score for reading story word e as the heard words h[j..j+k). null = no.
function matchScore(e, h, j, k) {
  const first = h[j];
  const joined = k === 1 ? first : h.slice(j, j + k).join("");
  if (sameWord(e.norm, joined)) return 2 - 0.05 * (k - 1);
  if (k === 2 && SHORT.get(`${first} ${h[j + 1]}`) === e.norm) return 1.95;
  if (e.kind === "number") {
    if (!isNumberish(first) || !isNumberish(h[j + k - 1])) return null;
    for (let x = j + 1; x < j + k - 1; x++) if (!isNumberish(h[x]) && !NUMBER_GLUE.has(h[x])) return null;
    return 1.8 - 0.01 * k;
  }
  if (k > 4) return null;
  const a = alike(e.norm, joined);
  if (e.kind === "name") {
    return a >= 0.55 ? 1.5 * a - 0.1 * (k - 1) : null;
  }
  if (e.norm.length >= 8 && a > 0.78) return 1.6 * a - 0.1 * (k - 1);
  return null;
}

const DROP_HEARD = -0.6, DROP_STORY = -1, DROP_ARTICLE = -0.3, WRONG = -0.9;
const LOOK_BACK = 25, LOOK_AHEAD = 12, MAX_JOIN = 8;

// Lines up heard text with the story.
//   cursor   index of the next word to read
// Returns { cursor, missed, tried, heardAs, passed }
//   cursor   where the reader is now (never goes backward)
//   missed   index of the word that stopped him, or null
//   tried    false when nothing in the text looked like reading the story
//   passed   true when he missed a word and kept reading past it
//   heardAs  what was heard where the missed word should be ("" = nothing)
export function follow(words, cursor, text, { partial = false } = {}) {
  const none = { cursor, missed: null, tried: false, heardAs: "", passed: false };
  const h = heardWords(text);
  // The last word of unfinished speech may be cut in half.
  if (partial) h.pop();
  if (!h.length || cursor >= words.length) return none;

  const lo = Math.max(0, cursor - LOOK_BACK);
  const hi = Math.min(words.length, cursor + h.length + LOOK_AHEAD);
  const n = hi - lo, m = h.length, c = cursor - lo;
  const score = Array.from({ length: n + 1 }, () => new Float64Array(m + 1).fill(-Infinity));
  const from = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(null));
  // He may go back a little and read up to the cursor again.
  for (let i = 0; i <= c; i++) score[i][0] = -0.02 * (c - i);

  const step = (i, j, di, dj, add, op) => {
    const s = score[i][j] + add;
    if (s > score[i + di][j + dj] + 1e-9) { score[i + di][j + dj] = s; from[i + di][j + dj] = { i, j, op }; }
  };
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= m; j++) {
      if (score[i][j] === -Infinity) continue;
      if (j < m) step(i, j, 0, 1, DROP_HEARD, "extra");
      if (i === n) continue;
      const e = words[lo + i];
      step(i, j, 1, 0, ARTICLES.has(e.norm) ? DROP_ARTICLE : DROP_STORY, "skipped");
      if (j === m) continue;
      step(i, j, 1, 1, WRONG, "wrong");
      for (let k = 1; k <= MAX_JOIN && j + k <= m; k++) {
        const s = matchScore(e, h, j, k);
        if (s !== null) step(i, j, 1, k, s, "read");
      }
      // two or three story words heard as one ("fly trap" as "flytrap")
      // or as their short form ("it is" as "it's")
      const pair = i + 2 <= n && SHORT.get(`${e.norm} ${words[lo + i + 1].norm}`);
      if (pair && pair === h[j]) step(i, j, 2, 1, 3.9, "read");
      let joined = e.norm;
      for (let k = 2; k <= 3 && i + k <= n; k++) {
        joined += words[lo + i + k - 1].norm;
        if (joined === h[j]) step(i, j, k, 1, 2 * k - 0.1, "read");
      }
    }
  }

  let end = 0;
  for (let i = 1; i <= n; i++) if (score[i][m] > score[end][m] + 1e-9) end = i;
  const path = [];
  for (let i = end, j = m; from[i][j]; ) { const f = from[i][j]; path.push({ ...f, i2: i, j2: j }); i = f.i; j = f.j; }
  path.reverse();

  const reads = path.filter((p) => p.op === "read");
  // More than a few words with little in common with the story is just talking.
  if (m > 3 && reads.length < m * 0.25) return none;
  // One to three words that do not match are a try at the next word.
  if (!reads.length) return { ...none, missed: cursor, tried: true, heardAs: h.join(" ") };
  const last = path.lastIndexOf(reads[reads.length - 1]);

  let at = cursor;
  for (let x = 0; x <= last; x++) {
    const p = path[x];
    if (lo + p.i2 <= cursor || p.op === "extra") continue;
    const idx = lo + p.i;
    if (p.op === "read" || (p.op !== "extra" && ARTICLES.has(words[idx].norm))) { at = lo + p.i2; continue; }
    const before = path[x - 1];
    const heardAs = p.op === "wrong" ? h[p.j] : before && before.op === "extra" ? h[before.j] : "";
    return { cursor: idx, missed: idx, tried: true, heardAs, passed: true };
  }
  // Words left over after the last match: he tried the next word and it came out wrong.
  const tail = h.slice(path[last].j2);
  const reached = lo + path[last].i2 >= cursor;
  if (tail.length && reached && at < words.length) {
    const recent = new Set(words.slice(Math.max(0, at - 12), at).map((w) => w.norm));
    if (!tail.every((w) => recent.has(w))) return { cursor: at, missed: at, tried: true, heardAs: tail.join(" "), passed: false };
  }
  return { cursor: at, missed: null, tried: true, heardAs: "", passed: false };
}

// One reading of one story. Feed it text; it keeps the place.
// A word gets two tries. The first miss stops him there. If the second try is
// wrong too, the word is marked red and the reader moves on by itself.
export class Reading {
  constructor(paragraphs) {
    this.words = prepareStory(paragraphs);
    this.cursor = 0;      // next word to read
    this.preview = 0;     // highlight while he is still talking
    this.goBack = null;   // word he just read past without saying, while still talking
    this.stuck = null;    // index of the word he missed once and can try again
    this.stops = new Map(); // index of every word that stopped him -> what was heard, each time
    this.red = new Set(); // words missed twice
    this.justRed = false;
    this.ms = 0;          // sound in the blocks where he was reading
  }
  get done() { return this.cursor >= this.words.length; }

  // Where to start again after a miss: a few words before it. The model hears a
  // word said all by itself badly (about half of right words fail), but hears it
  // well with two or three words in front.
  get restart() {
    const at = this.stuck ?? this.goBack;
    if (at === null) return null;
    let from = at;
    while (from > 0 && at - from < 3 && this.words[from - 1].para === this.words[at].para) from--;
    return { from, to: at };
  }

  // Text for speech still going on. Moves the highlight only; nothing is judged.
  hearPartial(text) {
    const r = follow(this.words, this.cursor, text, { partial: true });
    this.preview = Math.max(this.cursor, r.cursor);
    this.goBack = r.passed ? r.missed : null;
    return r;
  }
  // Text for a finished block of speech, and how long its sound was.
  // Adds "red" to what follow() returns: the word just marked red, or null.
  hearBlock(text, ms = 0) {
    let r = follow(this.words, this.cursor, text), red = null;
    if (r.tried) this.ms += ms;
    // Right after a word turns red he often tries it again. That is not a miss
    // of the next word, so one sound that matches nothing is let go.
    const again = this.justRed && r.missed === this.cursor && !r.passed && r.cursor === this.cursor;
    if (r.tried) this.justRed = false;
    if (again) return { ...r, missed: null, red };
    const note = () => this.stops.set(r.missed, [...(this.stops.get(r.missed) || []), r.heardAs]);
    if (r.missed !== null) note();
    if (r.missed !== null && r.missed === this.stuck) {
      red = r.missed;
      this.red.add(red);
      this.justRed = true;
      this.cursor = red + 1;
      // What he read after the red word, in the same breath, still counts.
      if (r.passed && !this.done) { r = follow(this.words, this.cursor, text); if (r.missed !== null) note(); }
      else r = { ...r, cursor: this.cursor, missed: null };
    }
    this.cursor = this.preview = Math.max(this.cursor, r.cursor);
    this.goBack = null;
    // Talk that is not reading, or reading up to the word again, leaves the retry open.
    if (r.missed !== null || red !== null || this.cursor > this.stuck) this.stuck = r.missed;
    return { ...r, red };
  }

  // What gets saved: words only, no sound.
  summary() {
    const list = (want) => [...this.stops].filter(([i]) => i < this.cursor && this.red.has(i) === want)
      .map(([i, heard]) => ({ word: this.words[i].text.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, ""), heard }));
    return {
      finished: this.done, wordsTotal: this.words.length, wordsRead: this.cursor - this.red.size,
      seconds: Math.round(this.ms / 1000), missed: list(true), fixed: list(false),
    };
  }
}
