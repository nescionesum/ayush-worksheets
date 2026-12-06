// One worksheet, English or Math. Same flow as the old pages: one question
// at a time, Check answer, instant feedback with the explanation, a "how was
// it" rating at the end, then the score and the misses. The difference is that
// answers are checked by the server, and only the first attempt counts.

import { el, clear, lsGet, lsSet, api, prettyDate, canSpeak, say, stopSpeaking, speakerButton } from "./util.js";

const L = "ABCD";

export async function renderSheet(root, subject, date, opts) {
  const sheet = await api(`sheet/${subject}/${date}`);
  const set = sheet.set;
  const qs = set.questions;
  const isMath = subject === "math";
  const isLeap = (q) => q.kind === "leap";

  let idx = 0;
  let phase = "quiz";
  let busy = false;
  const responses = sheet.responses.slice();      // {given, correct} once checked
  const reveals = { ...sheet.reveals };            // answer + why, once checked
  const drafts = new Array(qs.length).fill(null);
  let result = sheet.result;
  let autoread = lsGet("autoread") === "1";

  // ----- frame -----
  clear(root);
  const head = el("header", "top");
  const tools = el("div", "toolrow");
  const back = el("a", "backlink", "Back");
  back.href = opts.backTo;
  back.addEventListener("click", stopSpeaking);
  tools.appendChild(back);
  tools.appendChild(el("span", "spacer"));
  if (canSpeak) {
    const ar = el("button", "toggle", "Read to me");
    ar.type = "button";
    ar.setAttribute("aria-pressed", String(autoread));
    ar.addEventListener("click", () => {
      autoread = !autoread;
      ar.setAttribute("aria-pressed", String(autoread));
      lsSet("autoread", autoread ? "1" : "0");
      if (autoread) say("I will read the answers to you."); else stopSpeaking();
    });
    tools.appendChild(ar);
  }
  head.appendChild(tools);
  const tr = el("div", "titlerow");
  tr.appendChild(el("h1", null, opts.title));
  tr.appendChild(el("span", "datestamp", prettyDate(date)));
  head.appendChild(tr);
  const pips = el("div", "progress");
  pips.setAttribute("aria-hidden", "true");
  head.appendChild(pips);
  root.appendChild(head);
  const stage = el("div", "card");
  root.appendChild(stage);

  // ----- helpers -----
  function drawPips() {
    clear(pips);
    qs.forEach((q, i) => {
      const p = el("div", "pip" + (isMath && isLeap(q) ? " leap" : ""));
      if (responses[i]) p.className += responses[i].correct ? " done-right" : " done-wrong";
      if (i === idx && phase === "quiz") p.className += " now";
      pips.appendChild(p);
    });
  }
  function promptText(q) { return q.prompt + (q.italic ? " " + q.italic : ""); }
  function verdictText(i) {
    const r = responses[i], v = reveals[i];
    return (r.correct ? "Correct. " : `Not this time. The answer is ${v.answerText}. `) + v.why;
  }
  function draftReady(q, d) {
    if (q.type === "qr") return d && String(d.q || "").trim() !== "" && String(d.r || "").trim() !== "";
    if (!isMath || q.type === "mc") return d != null;
    return d != null && String(d).trim() !== "";
  }
  function isChoice(q) { return !isMath || q.type === "mc"; }
  function navRow(onBack, nextLabel, onNext, enabled) {
    const row = el("div", "actions");
    if (onBack) { const b = el("button", "btn ghost", "Back"); b.type = "button"; b.addEventListener("click", onBack); row.appendChild(b); }
    else row.appendChild(el("span"));
    const n = el("button", "btn", nextLabel);
    n.type = "button";
    n.disabled = enabled === false;
    n.addEventListener("click", onNext);
    row.appendChild(n);
    return { row, next: n };
  }
  const goBack = idx0 => (idx0 > 0 ? () => { idx = idx0 - 1; showQuestion(); } : null);

  // ----- one question -----
  function showQuestion() {
    phase = "quiz";
    clear(stage);
    const q = qs[idx];
    const leap = isMath && isLeap(q);
    stage.className = "card" + (leap ? " is-leap" : "");
    const answered = !!responses[idx];
    const shown = reveals[idx];          // present if answered, or the day is closed

    if (isMath) {
      const reviewCount = qs.filter((x) => !isLeap(x)).length;
      stage.appendChild(el("span", "eyebrow" + (leap ? " leap" : ""), leap
        ? `New ground · ${q.skillTitle || q.skill} · practice, not scored`
        : `Question ${idx + 1} of ${reviewCount} · ${q.skillTitle || q.skill}`));
    } else {
      stage.appendChild(el("span", "eyebrow", `Question ${idx + 1} of ${qs.length} · ${q.label || q.skill}`));
    }

    // English: passage before the first reading question
    if (!isMath && q.skill === "comprehension" && set.passage) {
      const firstComp = qs.findIndex((x) => x.skill === "comprehension") === idx;
      if (firstComp) {
        const pass = el("div", "passage");
        const ph = el("div", "passhead");
        ph.appendChild(el("h2", null, set.passageTitle || "Read this first"));
        if (canSpeak) ph.appendChild(speakerButton(() => set.passage));
        pass.appendChild(ph);
        pass.appendChild(el("p", null, set.passage));
        stage.appendChild(pass);
      } else {
        const d = el("details", "passage");
        d.appendChild(el("summary", null, "Read the passage again"));
        d.appendChild(el("p", null, set.passage));
        stage.appendChild(d);
      }
    }
    // Math: worked example before a new-ground question
    if (leap && q.example) {
      const ex = el("div", "example");
      const eh = el("div", "exhead");
      eh.appendChild(el("b", null, "How it works"));
      if (canSpeak) eh.appendChild(speakerButton(() => q.example));
      ex.appendChild(eh);
      ex.appendChild(el("p", null, q.example));
      stage.appendChild(ex);
    }

    const pw = el("div");
    pw.style.cssText = "display:flex;flex-direction:column;gap:8px";
    const p = el("p", "prompt");
    p.appendChild(document.createTextNode(q.prompt));
    if (q.italic) { p.appendChild(document.createTextNode(" ")); p.appendChild(el("em", null, q.italic)); }
    pw.appendChild(p);
    if (canSpeak) {
      const pr = el("div");
      pr.appendChild(speakerButton(() => promptText(q) + (isChoice(q) ? ". " + q.choices.map((c, i) => `${L[i]}. ${c}`).join(". ") : "")));
      pw.appendChild(pr);
    }
    stage.appendChild(pw);

    let checkNav = null;
    const setReady = () => { if (checkNav) checkNav.next.disabled = busy || !draftReady(q, drafts[idx]); };
    const locked = answered || !sheet.editable;

    if (isChoice(q)) {
      const box = el("div", "choices");
      const buttons = q.choices.map((t, i) => {
        const b = el("button", "choice");
        b.type = "button";
        b.appendChild(el("span", "letter", L[i]));
        b.appendChild(el("span", null, t));
        box.appendChild(b);
        if (!locked) b.addEventListener("click", () => {
          drafts[idx] = i;
          buttons.forEach((o, k) => { o.className = "choice" + (k === i ? " selected" : ""); });
          setReady();
        });
        return b;
      });
      stage.appendChild(box);
      if (locked) {
        buttons.forEach((b, i) => {
          b.disabled = true;
          b.className = "choice";
          const given = answered ? responses[idx].given : null;
          if (answered && i === given) b.className += responses[idx].correct ? " picked-right" : " picked-wrong";
          else if (shown && i === shown.answer) b.className += " show-right";
        });
      } else if (drafts[idx] != null) buttons[drafts[idx]].className = "choice selected";
    } else {
      const entry = el("div", "entry");
      const inputs = [];
      const mk = (cls, val, onInput) => {
        const inp = document.createElement("input");
        inp.type = "text"; inp.autocomplete = "off"; inp.spellcheck = false;
        inp.setAttribute("inputmode", "decimal");
        if (cls) inp.className = cls;
        inp.value = val || "";
        inp.addEventListener("input", () => { onInput(inp.value); setReady(); });
        inp.addEventListener("keydown", (e) => {
          if (e.key === "Enter" && checkNav && !checkNav.next.disabled) { e.preventDefault(); checkNav.next.click(); }
        });
        inputs.push(inp);
        return inp;
      };
      if (q.type === "qr") {
        const d = drafts[idx] || { q: "", r: "" };
        drafts[idx] = d;
        entry.appendChild(el("label", null, "Quotient"));
        entry.appendChild(mk("small", d.q, (v) => { d.q = v; }));
        entry.appendChild(el("label", null, "Remainder"));
        entry.appendChild(mk("small", d.r, (v) => { d.r = v; }));
      } else {
        entry.appendChild(mk("", drafts[idx], (v) => { drafts[idx] = v; }));
        if (q.unit) entry.appendChild(el("span", "unit", q.unit));
      }
      stage.appendChild(entry);
      if (locked) {
        inputs.forEach((inp) => {
          inp.disabled = true;
          if (answered) inp.className += responses[idx].correct ? " is-right" : " is-wrong";
        });
        if (answered) {
          const parts = q.type === "qr" ? String(responses[idx].given).split(" R ") : [responses[idx].given];
          inputs.forEach((inp, k) => { inp.value = parts[k] ?? ""; });
        }
      } else {
        stage.appendChild(el("p", "hint", "Type the number, then press Enter or Check answer."));
        setTimeout(() => inputs[0].focus(), 0);
      }
    }

    if (answered) {
      stage.appendChild(verdictBlock(idx));
      stage.appendChild(forwardNav().row);
    } else if (!sheet.editable) {
      const v = el("div", "verdict is-info");
      v.appendChild(el("b", null, "Not answered."));
      if (shown) { v.appendChild(el("p", null, `The answer is ${shown.answerText}.`)); v.appendChild(el("p", null, shown.why)); }
      stage.appendChild(v);
      stage.appendChild(forwardNav().row);
    } else {
      const err = el("p", "error hidden");
      stage.appendChild(err);
      checkNav = navRow(goBack(idx), "Check answer", async () => {
        if (busy || !draftReady(q, drafts[idx])) return;
        busy = true; setReady(); checkNav.next.textContent = "Checking";
        try {
          const r = await api(`check/${subject}/${date}`, { n: idx + 1, given: drafts[idx] });
          responses[idx] = { given: r.given, correct: r.correct };
          reveals[idx] = r.reveal;
          if (autoread) say(verdictText(idx));
          busy = false;
          showQuestion();
          const btns = stage.querySelectorAll(".btn");
          if (btns.length) btns[btns.length - 1].focus();
        } catch (e) {
          busy = false;
          checkNav.next.textContent = "Check answer";
          setReady();
          err.textContent = e.message;
          err.classList.remove("hidden");
        }
      }, draftReady(q, drafts[idx]));
      stage.appendChild(checkNav.row);
    }
    drawPips();
  }

  function verdictBlock(i) {
    const r = responses[i], v = reveals[i];
    const box = el("div", "verdict " + (r.correct ? "is-right" : "is-wrong"));
    const h = el("div", "vhead");
    h.appendChild(el("b", null, r.correct ? "Correct." : "Not this time."));
    if (canSpeak) h.appendChild(speakerButton(() => verdictText(i)));
    box.appendChild(h);
    if (!r.correct) box.appendChild(el("p", null, `The answer is ${v.answerText}.`));
    box.appendChild(el("p", null, v.why));
    return box;
  }

  function forwardNav() {
    const last = idx === qs.length - 1;
    const nextIsLeap = isMath && !last && isLeap(qs[idx + 1]) && !isLeap(qs[idx]);
    return navRow(goBack(idx), last ? "Finish" : nextIsLeap ? "On to new ground" : "Next question", () => {
      if (!last) { idx += 1; showQuestion(); return; }
      if (result || !sheet.editable) showScore(false);
      else showRating();
    });
  }

  // ----- end of sheet -----
  function showRating() {
    phase = "rate";
    clear(stage); stage.className = "card"; drawPips();
    stage.appendChild(el("span", "eyebrow", "One more question"));
    stage.appendChild(el("p", "prompt", "How was today's set?"));
    const err = el("p", "error hidden");
    const box = el("div", "rate");
    const send = async (felt) => {
      if (busy) return;
      busy = true;
      try {
        const r = await api(`finish/${subject}/${date}`, { felt });
        result = r.result;
        busy = false;
        showScore(true);
      } catch (e) {
        busy = false;
        err.textContent = e.message;
        err.classList.remove("hidden");
      }
    };
    [{ key: "hard", t: "Too hard", n: "I had to guess a lot." },
     { key: "right", t: "Just right", n: "I had to think, but I could do it." },
     { key: "easy", t: "Too easy", n: "I knew almost all of them straight away." }].forEach((o) => {
      const b = el("button", "ratebtn");
      b.type = "button";
      b.appendChild(el("b", null, o.t));
      b.appendChild(el("span", null, o.n));
      b.addEventListener("click", () => send(o.key));
      box.appendChild(b);
    });
    stage.appendChild(box);
    stage.appendChild(err);
    const row = el("div", "actions");
    row.appendChild(el("span"));
    const sk = el("button", "btn ghost", "Skip");
    sk.type = "button";
    sk.addEventListener("click", () => send(null));
    row.appendChild(sk);
    stage.appendChild(row);
  }

  function showScore(fresh) {
    phase = "score";
    clear(stage); stage.className = "card"; drawPips();
    if (!result) {
      stage.appendChild(el("span", "eyebrow", "Closed"));
      const answeredCount = responses.filter(Boolean).length;
      stage.appendChild(el("p", "note", answeredCount
        ? `This one was stopped after ${answeredCount} of ${qs.length} questions and the week is over.`
        : "This one was not done, and the week is over."));
    } else {
      stage.appendChild(el("span", "eyebrow", fresh ? "Finished" : "Already done"));
      const line = el("div", "scoreline");
      line.appendChild(el("span", "bignum", `${result.score}/${result.total}`));
      const t = result.total, s = result.score;
      line.appendChild(el("span", "note",
        s === t ? (isMath ? "Every review question right." : "Every one right.")
        : s >= t - (isMath ? 1 : 2) ? "Strong round."
        : s >= t / 2 ? "Decent round. Look over the misses."
        : "Worth going through the misses with a grown-up."));
      stage.appendChild(line);
      if (result.leapTotal) stage.appendChild(el("p", "leapline", `New ground: ${result.leapRight} of ${result.leapTotal}. Practice only, not part of the score.`));
      const sk = el("div", "skills");
      Object.entries(result.perSkill || {}).forEach(([id, p]) => {
        const row = el("div", "skillrow");
        const left = el("div", "skillname");
        if (isMath) { left.appendChild(el("span", "skillid", id)); left.appendChild(document.createTextNode(p.title || id)); }
        else left.appendChild(document.createTextNode({ possession: "Possessives" }[id] || id[0].toUpperCase() + id.slice(1)));
        if (p.kind === "leap") { left.appendChild(document.createTextNode(" ")); left.appendChild(el("span", "chip", "new")); }
        row.appendChild(left);
        row.appendChild(el("div", "tally", `${p.right}/${p.total}`));
        sk.appendChild(row);
      });
      stage.appendChild(sk);
    }
    const acts = el("div", "actions");
    const again = el("button", "btn ghost", "Go back through the questions");
    again.type = "button";
    again.addEventListener("click", () => { idx = 0; showQuestion(); });
    const miss = el("button", "btn", "Just the misses");
    miss.type = "button";
    miss.addEventListener("click", reviewMisses);
    acts.appendChild(again);
    acts.appendChild(miss);
    stage.appendChild(acts);
  }

  function reviewMisses() {
    clear(stage); stage.className = "card";
    stage.appendChild(el("span", "eyebrow", "What to look at again"));
    let any = false;
    qs.forEach((q, i) => {
      const r = responses[i], v = reveals[i];
      if (!r || r.correct || !v) return;
      any = true;
      const b = el("div", "verdict is-wrong");
      const h = el("div", "vhead");
      h.appendChild(el("b", null, isMath && isLeap(q) ? `New ground: ${q.skillTitle}` : `Question ${i + 1}`));
      if (canSpeak) h.appendChild(speakerButton(() => `${promptText(q)}. The answer is ${v.answerText}. ${v.why}`));
      b.appendChild(h);
      b.appendChild(el("p", null, promptText(q)));
      const gave = isChoice(q) ? `${L[r.given]}, ${q.choices[r.given]}` : r.given;
      b.appendChild(el("p", null, `You answered ${gave}. The answer is ${v.answerText}.`));
      b.appendChild(el("p", null, v.why));
      stage.appendChild(b);
    });
    if (!any) stage.appendChild(el("p", "note", "Nothing missed."));
    const row = el("div", "actions");
    row.appendChild(el("span"));
    const d = el("button", "btn ghost", "Back to the score");
    d.type = "button";
    d.addEventListener("click", () => showScore(false));
    row.appendChild(d);
    stage.appendChild(row);
  }

  // ----- start where he left off -----
  if (result || (!sheet.editable && responses.some(Boolean))) { showScore(false); return; }
  const open = responses.findIndex((r) => !r);
  if (sheet.editable && open === -1) { idx = qs.length - 1; showRating(); return; }
  idx = open === -1 ? 0 : open;
  showQuestion();
}
