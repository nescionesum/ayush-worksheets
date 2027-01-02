// Follows along while someone reads a story aloud.
//
// Plain logic with no screen and no microphone, so it can be tested on a
// computer (npm test). The speech model turns sound into text; this file lines
// that text up with the story and decides which words were read.
//
// Rules:
//  - Nothing stops the reader. A word he read past without saying right is a miss.
//    Going back and reading it right fixes it.
//  - Moving past a word needs proof: enough words after it read right.
//  - Names and numbers are judged loosely, because the speech model often
//    spells names its own way and writes numbers several ways. A name still has
//    to sound roughly right: "Je, je" is not "Jezero". Rare words ("thaumatin")
//    are judged the same way; the server says which ones are rare.
//  - Misses show only once he has finished the paragraph, so nothing makes him
//    stop in the middle of it.
//  - A missing or swapped "a", "an" or "the" is not a miss once the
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

// The model sometimes writes British spelling ("tumour"). Both forms become one.
const BRITISH = new Map(("aluminium aluminum,tyre tire,tyres tires,plough plow,ploughs plows,ploughed plowed,programme program,programmes programs,"
  + "catalogue catalog,dialogue dialog,mould mold,moulds molds,mouldy moldy,defence defense,offence offense,licence license,pretence pretense,"
  + "sceptic skeptic,sceptical skeptical,cheque check,cheques checks,jewellery jewelry,pyjamas pajamas,kerb curb,grey gray,aeroplane airplane,"
  + "aeroplanes airplanes,skilful skillful,sulphur sulfur,ageing aging,mum mom,maths math,foetus fetus,oesophagus esophagus,oestrogen estrogen")
  .split(",").map((p) => p.split(" ")));
const plainSpelling = new Map();
export function american(w) {
  let s = plainSpelling.get(w);
  if (s === undefined) {
    s = BRITISH.get(w) || w
      .replace(/^(?!scour)(.{2,})our(s|ed|ing|ful|less|ite|ites|able|hood|hoods)?$/, "$1or$2")
      .replace(/^(.*(?:fib|cent|met|lit|theat|calib|lust|somb|spect))re(s|d)?$/, "$1er$2")
      .replace(/^(.{3,})(i|y)s(e|es|ed|ing|er|ers|ation|ations)$/, "$1$2z$3")
      .replace(/^(travel|model|cancel|label|signal|fuel|level|channel|tunnel|funnel|marvel|counsel|dial|equal|total|spiral|swivel)l(ed|ing|er|ers)$/, "$1$2")
      .replace(/^(an|h|leuk|p|f|c)ae(?=m|d|c|s)/, "$1e");
    plainSpelling.set(w, s);
  }
  return s;
}

function sameWord(a, b) {
  if (a === b || american(a) === american(b)) return true;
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
// kind is "number", "name", "rare" or "word". rare: list of norms.
export function prepareStory(paragraphs, rare = []) {
  const isRare = new Set(rare);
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
  for (const w of words) if (w.kind === "word" && isRare.has(w.norm)) w.kind = "rare";
  return words;
}

export function heardWords(text) {
  return String(text || "").replace(/%/g, " percent ").split(/[\s\-\u2010-\u2015/]+/).map(bare).filter((w) => w && !FILLERS.has(w));
}

// Score for reading story word e as the heard words h[j..j+k). null = no.
function matchScore(e, h, j, k) {
  const first = h[j];
  const joined = k === 1 ? first : h.slice(j, j + k).join("");
  // "a" and "the" are everywhere, so matching one proves little
  if (sameWord(e.norm, joined)) return (ARTICLES.has(e.norm) ? 1 : 2) - 0.05 * (k - 1);
  if (k === 2 && SHORT.get(`${first} ${h[j + 1]}`) === e.norm) return 1.95;
  if (e.kind === "number") {
    if (!isNumberish(first) || !isNumberish(h[j + k - 1])) return null;
    for (let x = j + 1; x < j + k - 1; x++) if (!isNumberish(h[x]) && !NUMBER_GLUE.has(h[x])) return null;
    return 1.8 - 0.01 * k;
  }
  if (k > 4) return null;
  const a = alike(e.norm, joined);
  if (e.kind === "name" || e.kind === "rare") {
    return a >= 0.55 ? 1.5 * a - 0.1 * (k - 1) : null;
  }
  if (e.norm.length >= 8 && a > 0.78) return 1.6 * a - 0.1 * (k - 1);
  return null;
}

const DROP_HEARD = -0.6, DROP_STORY = -1, DROP_ARTICLE = -0.3, WRONG = -0.9;
const LOOK_BACK = 25, LOOK_AHEAD = 12, MAX_JOIN = 8;

// Lines up heard text with the story.
//   cursor   index of the next word to read
// Returns { tried, reads, wrong, tail }
//   tried    false when nothing in the text looked like reading the story
//   reads    indexes of the story words read right, in order (may be before the cursor)
//   wrong    Map index -> what was heard in its place ("" = nothing)
//   tail     what was heard after the last right word, or "" (a try at the next word)
export function follow(words, cursor, text, { partial = false } = {}) {
  const none = { tried: false, reads: [], wrong: new Map(), tail: "" };
  const h = heardWords(text);
  // The last word of unfinished speech may be cut in half.
  if (partial) h.pop();
  if (!h.length || cursor >= words.length) return none;

  // He may go back to fix a word, as far as the start of the paragraph he just read.
  let lo = Math.max(0, cursor - LOOK_BACK);
  const para = cursor ? words[cursor - 1].para : 0;
  while (lo > 0 && words[lo - 1].para === para) lo--;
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
  if (!reads.length) return { ...none, tried: true, tail: h.join(" ") };
  const last = path.lastIndexOf(reads[reads.length - 1]);

  const got = [], wrong = new Map();
  for (let x = 0; x <= last; x++) {
    const p = path[x], before = path[x - 1];
    if (p.op === "read") for (let i = p.i; i < p.i2; i++) got.push(lo + i);
    else if (p.op === "wrong") wrong.set(lo + p.i, h[p.j]);
    else if (p.op === "skipped") wrong.set(lo + p.i, before && before.op === "extra" ? h[before.j] : "");
  }
  // Words left over after the last match. Repeating what he just read is not a try.
  const tail = h.slice(path[last].j2), at = got[got.length - 1] + 1;
  const recent = new Set(words.slice(Math.max(0, at - 12), at).map((w) => w.norm));
  return { tried: true, reads: got, wrong, tail: tail.every((w) => recent.has(w)) ? "" : tail.join(" ") };
}

// One reading of one story. Feed it text; it keeps the place and never stops him.
export class Reading {
  constructor(paragraphs, rare) {
    this.words = prepareStory(paragraphs, rare);
    this.cursor = 0;         // next word to read
    this.got = new Set();    // words read right
    this.pink = new Set();   // words he read past without saying right
    this.trying = null;      // next word, if he just tried it and it came out wrong
    this.heard = new Map();  // word -> what was heard instead, each time
    this.slips = new Set();  // words that were pink at some time
    this.preview = { cursor: 0, got: new Set() }; // highlight while he is still talking
    this.ms = 0;             // sound in the blocks where he was reading
  }
  get done() { return this.cursor >= this.words.length; }
  // For the screen: "read" (yellow), "passed" (pale: read past, not heard right),
  // "pink" (the same, once the paragraph is finished) or ""
  look(i) {
    if (this.got.has(i) || this.preview.got.has(i)) return "read";
    if (this.pink.has(i)) return this.finished(this.words[i].para) ? "pink" : "passed";
    if (i < this.cursor) return "read"; // a forgiven "a" or "the"
    return i < this.preview.cursor ? "passed" : "";
  }
  finished(para) { return this.done || this.words[this.cursor].para > para; }
  // Pink words of the paragraph he just finished, until he starts the next one.
  get toFix() {
    const now = this.words[this.cursor], before = this.words[this.cursor - 1];
    if (!now || !before || now.para === before.para) return [];
    return [...this.pink].filter((i) => this.words[i].para === before.para).sort((a, b) => a - b);
  }

  // How far the words read right take him, and which words that leaves behind.
  // One stray match further on must not drag him along: a gap of one word needs
  // two right words after it (or one long one), a bigger gap needs more.
  advance(reads) {
    const got = new Set([...this.got, ...reads]), missed = [];
    const reach = reads.length ? reads[reads.length - 1] + 1 : 0;
    let at = this.cursor;
    while (at < reach) {
      if (got.has(at)) { at++; continue; }
      let end = at;
      const gap = [];
      for (; !got.has(end); end++) if (!ARTICLES.has(this.words[end].norm)) gap.push(end);
      const after = reads.filter((i) => i >= end);
      const need = Math.min(6, Math.max(2, gap.length));
      if (gap.length && after.length < need && !(gap.length === 1 && this.words[after[0]]?.norm.length >= 4)) break;
      missed.push(...gap);
      at = end;
    }
    return { cursor: at, got, missed };
  }

  // Text for speech still going on. Moves the highlight only; nothing is judged.
  hearPartial(text) {
    const a = this.advance(follow(this.words, this.cursor, text, { partial: true }).reads);
    this.preview = { cursor: a.cursor, got: new Set([...a.got].filter((i) => i < a.cursor)) };
  }

  // Text for a finished block of speech, and how long its sound was.
  // Returns { tried, pink, fixed }: words that just turned pink, or yellow again.
  hearBlock(text, ms = 0) {
    const r = follow(this.words, this.cursor, text);
    this.preview = { cursor: this.cursor, got: new Set() };
    if (!r.tried) return { tried: false, pink: [], fixed: [] };
    this.ms += ms;
    const was = this.trying;
    const a = this.advance(r.reads);
    const fixed = r.reads.filter((i) => this.pink.has(i) || i === was);
    this.got = a.got; this.cursor = a.cursor;
    fixed.forEach((i) => this.pink.delete(i));
    for (const i of a.missed) this.miss(i, i === was ? "" : r.wrong.get(i));
    const pink = [...a.missed];
    this.trying = null;
    const left = this.words.length - this.cursor;
    if (r.tail && left) {
      // The end of the story has no later words to prove he moved on.
      if (left <= 3 && r.tail.split(" ").length >= left) {
        for (let i = this.cursor; i < this.words.length; i++) if (!this.got.has(i)) { this.miss(i, r.tail); pink.push(i); }
        this.cursor = this.words.length;
      } else if (r.tail.split(" ").some((w) => alike(this.words[this.cursor].norm, w) >= 0.4)) {
        // Close to the next word: a try at it. Anything else is just noise.
        this.trying = this.cursor;
        this.note(this.cursor, r.tail);
        this.slips.add(this.cursor);
        pink.push(this.cursor);
      }
    }
    this.preview.cursor = this.cursor;
    return { tried: true, pink, fixed };
  }
  note(i, heard) { if (heard) this.heard.set(i, [...(this.heard.get(i) || []), heard]); }
  miss(i, heard) { this.pink.add(i); this.slips.add(i); this.note(i, heard); }

  // What gets saved: words only, no sound.
  summary() {
    const list = (xs) => xs.sort((a, b) => a - b).map((i) => ({
      word: this.words[i].text.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, ""), heard: this.heard.get(i) || [""],
    }));
    return {
      finished: this.done, wordsTotal: this.words.length, wordsRead: this.cursor - this.pink.size,
      seconds: Math.round(this.ms / 1000), missed: list([...this.pink]),
      fixed: list([...this.slips].filter((i) => this.got.has(i))),
    };
  }
}
