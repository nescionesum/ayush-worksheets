// Spelling practice. The phone says the word, a sentence, then the word again.
// Ayush types it and sees right away if it is right. A missed word comes back
// at the end of the list, up to 3 tries in all. The score counts first tries.

import { el, clear, api, prettyDate, canSpeak, speak, stopSpeaking } from "./util.js";

const MAX_TRIES = 3;
const norm = (s) => String(s ?? "").trim().toLowerCase().replace(/\s+/g, " ").replace(/[’‘]/g, "'");

function speakWord(w) {
  speak([w.word, w.sentence, w.word].map((text, i) => ({ text, rate: i === 1 ? 0.95 : 0.8 })).filter((p) => p.text));
}

const ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"];

// Laid out like the phone's own keyboard: big keys across the full width,
// delete on the right of the bottom letter row, and Check where Enter is.
function keyboard(press) {
  const kb = el("div", "kbd");
  const key = (label, cls, onTap, aria) => {
    const b = el("button", "key" + (cls ? " " + cls : ""), label);
    b.type = "button";
    if (aria) b.setAttribute("aria-label", aria);
    // pointerdown reacts the moment a finger lands, like a real keyboard
    b.addEventListener("pointerdown", (e) => { e.preventDefault(); if (!b.disabled) onTap(); });
    b.addEventListener("click", (e) => { if (e.detail === 0 && !b.disabled) onTap(); }); // keyboard/accessibility
    return b;
  };
  ROWS.forEach((letters, r) => {
    const row = el("div", "kbrow" + (r === 1 ? " inset" : ""));
    if (r === 2) row.appendChild(key("'", "side", () => press("'"), "apostrophe"));
    for (const ch of letters) row.appendChild(key(ch.toUpperCase(), null, () => press(ch)));
    if (r === 2) row.appendChild(key("⌫", "side", () => press("back"), "delete"));
    kb.appendChild(row);
  });
  const last = el("div", "kbrow");
  const check = key("Check", "enter", () => press("check"), "check");
  last.appendChild(check);
  kb.appendChild(last);
  kb.check = check;
  return kb;
}

// opts.practiceId set: a random review of old words (its own API routes, no day).
export async function renderSpelling(root, date, opts) {
  const pid = opts.practiceId;
  const paths = pid
    ? { sheet: `practice/${pid}`, check: `practice/${pid}/check`, finish: `practice/${pid}/finish` }
    : { sheet: `sheet/spelling/${date}`, check: `check/spelling/${date}`, finish: `finish/spelling/${date}` };
  const sheet = await api(paths.sheet);
  const words = sheet.set.words;
  const attempts = sheet.attempts.map((a) => (a ? a.slice() : []));
  let result = sheet.result;
  let busy = false;

  const isRight = (i) => attempts[i].some((a) => norm(a) === norm(words[i].word));
  const isDone = (i) => isRight(i) || attempts[i].length >= MAX_TRIES;
  // Words still to do, in list order; a miss goes to the back.
  let queue = words.map((_, i) => i).filter((i) => !isDone(i));

  // ----- frame -----
  clear(root);
  const head = el("header", "top");
  const tools = el("div", "toolrow");
  const back = el("a", "backlink", "Back");
  back.href = opts.backTo;
  back.addEventListener("click", stopSpeaking);
  tools.appendChild(back);
  head.appendChild(tools);
  const tr = el("div", "titlerow");
  tr.appendChild(el("h1", null, pid ? "Review old words" : "Spelling"));
  tr.appendChild(el("span", "datestamp", prettyDate(sheet.date || date)));
  head.appendChild(tr);
  if (pid) head.appendChild(el("p", "note", "Words from earlier lists. Just for practice: it does not change the streak."));
  else if (sheet.set.unit) head.appendChild(el("p", "note", sheet.set.unit));
  const pips = el("div", "progress");
  pips.setAttribute("aria-hidden", "true");
  head.appendChild(pips);
  root.appendChild(head);
  const stage = el("div", "card");
  root.appendChild(stage);

  function drawPips(current) {
    clear(pips);
    words.forEach((w, i) => {
      const p = el("div", "pip");
      if (attempts[i].length) {
        if (norm(attempts[i][0]) === norm(w.word)) p.className += " done-right";
        else if (isRight(i)) p.className += " done-later";
        else if (isDone(i)) p.className += " done-wrong";
        else p.className += " retry";
      }
      if (i === current) p.className += " now";
      pips.appendChild(p);
    });
  }

  // ----- one word -----
  function showWord() {
    if (!queue.length) return finish();
    const i = queue[0];
    const w = words[i];
    const tryNo = attempts[i].length + 1;
    clear(stage);
    drawPips(i);
    const doneCount = words.filter((_, k) => isDone(k)).length;
    stage.appendChild(el("span", "eyebrow", `Word ${doneCount + 1} of ${words.length}${tryNo > 1 ? ` · try ${tryNo} of ${MAX_TRIES}` : ""}${w.kind === "review" && !pid ? " · review" : ""}${w.kind === "throwback" ? " · throwback" : ""}`));

    const hear = el("button", "btn hear", "Hear the word");
    hear.type = "button";
    hear.addEventListener("click", () => speakWord(w));
    stage.appendChild(hear);
    if (!canSpeak) stage.appendChild(el("p", "error", "This phone cannot read words aloud. Ask a grown-up to read them."));

    // Typed letters show as tiles. The phone keyboard never opens, so
    // autocorrect cannot fill in the answer.
    let typed = "";
    const display = el("div", "spellbox");
    display.setAttribute("aria-live", "polite");
    stage.appendChild(display);
    const err = el("p", "error hidden");
    stage.appendChild(err);

    let check;

    function redraw() {
      clear(display);
      if (!typed) display.appendChild(el("span", "spellhint", "Tap the letters"));
      for (const ch of typed) display.appendChild(el("span", "tile", ch));
      check.disabled = busy || !typed.trim();
    }
    function press(k) {
      if (busy) return;
      if (k === "check") { if (!check.disabled) check.click(); return; }
      if (k === "back") typed = typed.slice(0, -1);
      else if (typed.length < 24) typed += k;
      redraw();
    }
    const kb = keyboard(press);
    check = kb.check;
    stage.appendChild(kb);
    document.body.classList.add("has-kbd");
    redraw();

    const onKey = (e) => {
      if (!document.body.contains(display)) { document.removeEventListener("keydown", onKey); return; }
      if (e.key === "Enter" && !check.disabled) { e.preventDefault(); check.click(); }
      else if (e.key === "Backspace") { e.preventDefault(); press("back"); }
      else if (/^[a-zA-Z']$/.test(e.key)) press(e.key.toLowerCase());
    };
    document.addEventListener("keydown", onKey);
    const inp = { get value() { return typed; } };
    check.addEventListener("click", async () => {
      if (busy || !inp.value.trim()) return;
      busy = true; check.disabled = true; check.textContent = "Checking";
      try {
        const r = await api(paths.check, { n: i + 1, given: inp.value });
        if (!r.repeat) attempts[i].push(inp.value.trim());
        busy = false;
        showVerdict(i, inp.value.trim(), r);
      } catch (e) {
        busy = false; check.textContent = "Check"; redraw();
        err.textContent = e.message; err.classList.remove("hidden");
      }
    });
    setTimeout(() => speakWord(w), 150);
  }

  function showVerdict(i, given, r) {
    const w = words[i];
    document.body.classList.remove("has-kbd");
    clear(stage);
    drawPips(i);
    const v = el("div", "verdict " + (r.correct ? "is-right" : "is-wrong"));
    v.appendChild(el("b", null, r.correct ? "Correct." : "Not this time."));
    if (!r.correct) {
      const yt = el("p", "typed");
      yt.appendChild(document.createTextNode("You typed: "));
      yt.appendChild(el("strong", "wrongword", given));
      v.appendChild(yt);
      const sp = el("p", "spelled");
      sp.appendChild(document.createTextNode("It is spelled: "));
      sp.appendChild(el("strong", "rightword", w.word));
      v.appendChild(sp);
      v.appendChild(el("p", null, r.done ? "Look at it closely. We will practice it again another day." : "Look at it closely. This word will come back at the end."));
    }
    stage.appendChild(v);
    queue.shift();
    if (!r.done) queue.push(i);
    const row = el("div", "actions");
    row.appendChild(el("span"));
    const next = el("button", "btn", queue.length ? "Next word" : "Finish");
    next.type = "button";
    next.addEventListener("click", showWord);
    row.appendChild(next);
    stage.appendChild(row);
    next.focus();
  }

  async function finish() {
    if (!result) {
      clear(stage);
      stage.appendChild(el("p", "note", "Saving."));
      try {
        result = (await api(paths.finish, {})).result;
      } catch (e) {
        clear(stage);
        stage.appendChild(el("p", "error", e.message));
        const b = el("button", "btn", "Try again");
        b.addEventListener("click", finish);
        stage.appendChild(b);
        return;
      }
    }
    showSummary();
  }

  function showSummary() {
    document.body.classList.remove("has-kbd");
    clear(stage);
    drawPips(-1);
    if (result) {
      stage.appendChild(el("span", "eyebrow", "Finished"));
      const line = el("div", "scoreline");
      line.appendChild(el("span", "bignum", `${result.score}/${result.total}`));
      line.appendChild(el("span", "note", "right on the first try"));
      stage.appendChild(line);
      if (pid && opts.onAgain) {
        const again = el("button", "btn ghost", "Another set of old words");
        again.type = "button";
        again.addEventListener("click", opts.onAgain);
        stage.appendChild(again);
      }
    } else {
      stage.appendChild(el("span", "eyebrow", "Closed"));
      stage.appendChild(el("p", "note", "This one was not finished, and the week is over."));
    }
    const list = el("div", "skills");
    words.forEach((w, i) => {
      const row = el("div", "skillrow");
      const left = el("div", "skillname");
      left.appendChild(document.createTextNode(w.word));
      if (w.kind === "review" && !pid) { left.appendChild(document.createTextNode(" ")); left.appendChild(el("span", "chip", "review")); }
      if (w.kind === "throwback") { left.appendChild(document.createTextNode(" ")); left.appendChild(el("span", "chip throwback", "throwback")); }
      row.appendChild(left);
      const a = attempts[i];
      let status = "not done";
      if (a.length) {
        if (norm(a[0]) === norm(w.word)) status = "first try";
        else if (isRight(i)) status = `got it on try ${a.findIndex((x) => norm(x) === norm(w.word)) + 1}`;
        else status = `missed: ${a.join(", ")}`;
      }
      row.appendChild(el("div", "tally", status));
      list.appendChild(row);
    });
    stage.appendChild(list);
  }

  if (result || !sheet.editable) showSummary();
  else showWord();
}
