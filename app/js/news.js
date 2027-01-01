// The Kids' Tech and Science Times in the app.
//   #/news/<date>      the paper: list of stories, Word Lab, thinking question
//   #/news/<date>/<n>  one story, with its question at the end
// The question appears once he has scrolled to the end of the story and the
// page has been open long enough (time only counts while the screen is on
// this page). Answering it marks the story read. Only the first answer counts.

import { el, clear, api, prettyDate, stopSpeaking } from "./util.js";
import { storyReader } from "./readaloud.js";

const L = "ABCD";
const minutes = (words) => Math.max(1, Math.round(words / 130));

function header(root, backHref, backText) {
  const head = el("header", "top");
  const tools = el("div", "toolrow");
  const back = el("a", "backlink", backText);
  back.href = backHref;
  tools.appendChild(back);
  head.appendChild(tools);
  root.appendChild(head);
  return head;
}

// ---------- the paper ----------
export async function renderPaper(root, date) {
  const paper = await api(`news/${date}`);
  clear(root);
  const head = header(root, `#/day/${date}`, "Back to the day");
  const mast = el("div", "masthead");
  mast.appendChild(el("span", "eyebrow", prettyDate(date)));
  mast.appendChild(el("h1", null, paper.title || "The Kids' Tech and Science Times"));
  head.appendChild(mast);
  head.appendChild(el("p", "note", paper.editable
    ? `${paper.read} of ${paper.total} stories read. Read a story to the end to get its question.`
    : `This week is closed. ${paper.read} of ${paper.total} stories were read. You can still read them.`));
  if (paper.shorter || paper.note) head.appendChild(el("p", "note", paper.note || "A shorter edition today."));

  const list = el("div", "storylist");
  for (const s of paper.stories) {
    const b = el("button", "storycard" + (s.read ? " is-read" : ""));
    b.type = "button";
    const top = el("div", "storytop");
    top.appendChild(el("span", "desk", s.desk));
    top.appendChild(el("span", "mins", `${minutes(s.words)} min`));
    b.appendChild(top);
    b.appendChild(el("b", null, s.headline));
    b.appendChild(el("span", "deck", s.deck));
    const st = el("span", "readmark");
    if (s.read) st.textContent = s.correct ? "Read. Question right." : "Read. Question missed.";
    else st.textContent = s.opened ? "Started" : (paper.editable ? "Not read yet" : "Not read");
    b.appendChild(st);
    b.setAttribute("aria-label", `${s.headline}. ${st.textContent}`);
    b.addEventListener("click", () => (location.hash = `#/news/${date}/${s.n}`));
    list.appendChild(b);
  }
  root.appendChild(list);

  if (paper.wordLab.length) {
    const c = el("div", "card");
    c.appendChild(el("span", "eyebrow", "Word Lab"));
    const dl = el("dl", "wordlab");
    for (const w of paper.wordLab) { dl.appendChild(el("dt", null, w.word)); dl.appendChild(el("dd", null, w.meaning)); }
    c.appendChild(dl);
    root.appendChild(c);
  }
  if (paper.thinkingQuestion) {
    const c = el("div", "card");
    c.appendChild(el("span", "eyebrow", "Kid Thinking Question"));
    c.appendChild(el("p", "prompt", paper.thinkingQuestion));
    root.appendChild(c);
  }
  if (paper.references.length) {
    const c = el("div", "card");
    c.appendChild(el("span", "eyebrow", "Where the stories came from"));
    const ol = el("ol", "refs");
    for (const r of paper.references) ol.appendChild(el("li", null, r.source ? `${r.title}, ${r.source}` : r.title));
    c.appendChild(ol);
    root.appendChild(c);
  }
}

// ---------- one story ----------
export async function renderStory(root, date, n) {
  const paper = await api(`news/${date}`);
  const s = paper.stories.find((x) => x.n === Number(n));
  if (!s) throw new Error("No such story.");
  clear(root);
  const head = header(root, `#/news/${date}`, "Back to the paper");
  head.appendChild(el("span", "eyebrow", s.desk));
  head.appendChild(el("h1", "headline", s.headline));
  head.appendChild(el("p", "deck", s.deck));

  // Tap a word to hear it. In the Android app there is also Read aloud.
  // What he missed and how fast he read is saved while the week is open.
  const saveReading = async (reading) => {
    if (!paper.editable) return;
    const send = () => api(`news/${date}/aloud`, { n: s.n, reading });
    await send().catch((e) => { if (e.status === 0 || e.status >= 500) setTimeout(() => send().catch(() => {}), 4000); });
  };
  const reader = storyReader(s, saveReading);
  if (reader.controls) head.appendChild(reader.controls);
  root.appendChild(reader.body);
  const end = el("div", "storyend");
  root.appendChild(end);

  const qcard = el("div", "card qcard");
  root.appendChild(qcard);

  // Tell the server when he first opened it (for the time check).
  if (paper.editable && !s.read) api(`news/${date}/open`, { n: s.n }).catch(() => {});

  let seconds = 0, reachedEnd = false, timer = null, observer = null, busy = false, choice = null;
  const stop = () => { if (timer) clearInterval(timer); timer = null; if (observer) observer.disconnect(); window.removeEventListener("hashchange", stop); };
  window.addEventListener("hashchange", stop);
  window.addEventListener("hashchange", () => { reader.close(); stopSpeaking(); }, { once: true });

  const nav = () => {
    const row = el("div", "actions");
    const back = el("a", "btn ghost", "Back to the paper");
    back.href = `#/news/${date}`;
    row.appendChild(back);
    const next = paper.stories.find((x) => x.n > s.n && !x.read) || paper.stories.find((x) => x.n !== s.n && !x.read);
    if (next) {
      const b = el("a", "btn", "Next story");
      b.href = `#/news/${date}/${next.n}`;
      row.appendChild(b);
    }
    return row;
  };

  const choices = (locked, given, correct, answer) => {
    const box = el("div", "choices");
    const buttons = s.question.choices.map((t, i) => {
      const b = el("button", "choice");
      b.type = "button";
      b.appendChild(el("span", "letter", L[i]));
      b.appendChild(el("span", null, t));
      if (locked) {
        b.disabled = true;
        if (given === i) b.className += correct ? " picked-right" : " picked-wrong";
        else if (answer === i) b.className += " show-right";
      }
      box.appendChild(b);
      return b;
    });
    return { box, buttons };
  };

  const verdict = (correct, reveal) => {
    const v = el("div", "verdict " + (correct ? "is-right" : "is-wrong"));
    v.appendChild(el("b", null, correct ? "Correct." : "Not this time."));
    if (!correct) v.appendChild(el("p", null, `The answer is ${reveal.answerText}.`));
    v.appendChild(el("p", null, reveal.why));
    return v;
  };

  function draw() {
    clear(qcard);
    qcard.appendChild(el("span", "eyebrow", "Question"));
    if (!s.question) { qcard.appendChild(el("p", "note", "No question for this story.")); qcard.appendChild(nav()); return; }

    if (s.read) {
      qcard.appendChild(el("p", "prompt", s.question.prompt));
      qcard.appendChild(choices(true, s.given, s.correct, s.reveal && s.reveal.answer).box);
      qcard.appendChild(verdict(s.correct, s.reveal));
      qcard.appendChild(nav());
      return;
    }
    if (!paper.editable) {
      qcard.appendChild(el("p", "prompt", s.question.prompt));
      qcard.appendChild(choices(true, null, null, s.reveal && s.reveal.answer).box);
      const v = el("div", "verdict is-info");
      v.appendChild(el("b", null, "Not answered."));
      if (s.reveal) { v.appendChild(el("p", null, `The answer is ${s.reveal.answerText}.`)); v.appendChild(el("p", null, s.reveal.why)); }
      qcard.appendChild(v);
      qcard.appendChild(nav());
      return;
    }
    if (!reachedEnd || seconds < s.minSeconds) {
      qcard.classList.add("locked");
      qcard.appendChild(el("p", "note", !reachedEnd
        ? "Read to the end of the story and the question will show up here."
        : "Take your time. The question shows up in a moment."));
      return;
    }
    qcard.classList.remove("locked");
    qcard.appendChild(el("p", "prompt", s.question.prompt));
    const { box, buttons } = choices(false);
    qcard.appendChild(box);
    const err = el("p", "error hidden");
    const row = el("div", "actions");
    const check = el("button", "btn", "Check answer");
    check.disabled = choice == null;
    buttons.forEach((b, i) => b.addEventListener("click", () => {
      choice = i;
      buttons.forEach((o, k) => { o.className = "choice" + (k === i ? " selected" : ""); });
      check.disabled = busy;
    }));
    if (choice != null) buttons[choice].className = "choice selected";
    check.addEventListener("click", async () => {
      if (busy || choice == null) return;
      busy = true; check.disabled = true; check.textContent = "Checking";
      try {
        const r = await api(`news/${date}/answer`, { n: s.n, given: choice, seconds });
        Object.assign(s, { read: true, given: r.given, correct: r.correct, reveal: r.reveal });
        stop();
        draw();
      } catch (e) {
        busy = false; check.textContent = "Check answer"; check.disabled = false;
        err.textContent = e.message; err.classList.remove("hidden");
      }
    });
    qcard.appendChild(err);
    row.appendChild(el("span", "spacer"));
    row.appendChild(check);
    qcard.appendChild(row);
  }

  if (paper.editable && !s.read && s.question) {
    // Count seconds only while this page is on screen.
    timer = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      seconds += 1;
      if (seconds === s.minSeconds && reachedEnd) draw();
    }, 1000);
    observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting) && !reachedEnd) { reachedEnd = true; draw(); }
    });
    observer.observe(end);
  }
  draw();
}
