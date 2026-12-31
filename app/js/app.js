// Screens: setup (first open), home (streak + calendar), day, worksheet.
// Routes live in the address hash so Android's back button works:
//   #/                     home
//   #/day/2026-12-03       one day
//   #/english/2026-12-03   a worksheet (also #/math/..., #/spelling/...)
//   #/practice/<id>        a random review of old spelling words
//   #/news/2026-12-03      that day's Kids Tech Times (#/news/<date>/<n> for one story)

import { el, clear, lsGet, lsSet, api, prettyDate, shortDate, dowShort, dayNum, monthShort } from "./util.js";
import { renderSheet } from "./player.js";
import { renderSpelling } from "./spelling.js";
import { renderPaper, renderStory } from "./news.js";

const app = document.getElementById("app");
const SUBJECT_NAME = { english: "Morning English", math: "Morning Math", spelling: "Spelling" };
const SUBJECT_COLOR = { english: "#0f6e6a", math: "#2f5fb3", spelling: "#b4532a", news: "#4a5663" };
let status = null;

if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});

window.addEventListener("hashchange", route);
route();

async function route() {
  document.body.removeAttribute("data-subject");
  document.body.classList.remove("has-kbd");
  window.scrollTo(0, 0);
  if (!lsGet("appKey")) return setup();
  const [, kind, date, extra] = (location.hash || "#/").slice(1).split("/");
  try {
    if (kind === "day" && date) return await dayView(date);
    if (kind === "spelling" && date) {
      document.body.dataset.subject = "spelling";
      return await renderSpelling(app, date, { backTo: `#/day/${date}` });
    }
    if (kind === "news" && date) {
      document.body.dataset.subject = "news";
      return extra ? await renderStory(app, date, extra) : await renderPaper(app, date);
    }
    if (kind === "practice" && date) {
      document.body.dataset.subject = "spelling";
      return await renderSpelling(app, null, { backTo: "#/", practiceId: date, onAgain: startPractice });
    }
    if ((kind === "english" || kind === "math") && date) {
      document.body.dataset.subject = kind;
      return await renderSheet(app, kind, date, { backTo: `#/day/${date}`, title: SUBJECT_NAME[kind] });
    }
    return await home();
  } catch (e) {
    if (e.status === 401) { lsSet("appKey", ""); return setup("That app key did not work."); }
    showError(e.message);
  }
}

function showError(msg) {
  clear(app);
  const c = el("div", "card");
  c.appendChild(el("span", "eyebrow", "Something went wrong"));
  c.appendChild(el("p", "note", msg));
  const b = el("button", "btn", "Try again");
  b.addEventListener("click", route);
  c.appendChild(b);
  app.appendChild(c);
}

// Starts (or picks up) a random review of old spelling words.
async function startPractice() {
  try {
    const r = await api("practice/start", {});
    const target = `#/practice/${r.id}`;
    if (location.hash === target) route(); else location.hash = target;
  } catch (e) {
    if (e.status === 401) { lsSet("appKey", ""); return setup("That app key did not work."); }
    showError(e.message);
  }
}

// ---------- first open ----------
function setup(problem) {
  clear(app);
  const head = el("header", "top");
  head.appendChild(el("h1", null, "Ayush Worksheets"));
  app.appendChild(head);
  const c = el("div", "card setup");
  c.appendChild(el("span", "eyebrow", "One-time setup"));
  c.appendChild(el("p", "note", "Ask Dada for the app key and type it here. This phone remembers it."));
  if (problem) c.appendChild(el("p", "error", problem));
  const inp = document.createElement("input");
  inp.type = "password"; inp.autocomplete = "off"; inp.placeholder = "App key";
  c.appendChild(inp);
  const b = el("button", "btn", "Save");
  b.addEventListener("click", () => { if (inp.value.trim()) { lsSet("appKey", inp.value.trim()); route(); } });
  inp.addEventListener("keydown", (e) => { if (e.key === "Enter") b.click(); });
  c.appendChild(b);
  app.appendChild(c);
}

// ---------- home ----------
async function home() {
  status = await api("status");
  clear(app);
  const head = el("header", "top");
  const tr = el("div", "titlerow");
  tr.appendChild(el("h1", null, "Ayush Worksheets"));
  tr.appendChild(el("span", "datestamp", prettyDate(status.today)));
  head.appendChild(tr);
  app.appendChild(head);

  // streak tiles, like the reading app he likes
  const s = status.streak;
  const stats = el("div", "stats");
  stats.appendChild(statTile(s.current, "Current streak", s.startedOn ? `since ${shortDate(s.startedOn)}` : "Finish today to start one"));
  stats.appendChild(statTile(s.longest, "Longest streak", ""));
  app.appendChild(stats);

  if (s.atRisk > 0 && !status.weekClosed) {
    const n = s.atRisk;
    app.appendChild(el("div", "risk",
      `${n} ${n === 1 ? "day" : "days"} still to finish this week. Do ${n === 1 ? "it" : "them"} before ${status.cutoff} or the streak resets.`));
  }

  // this week, big tiles
  const wk = el("div", "card");
  wk.appendChild(el("span", "eyebrow", status.weekClosed ? "This week (closed)" : "This week"));
  const row = el("div", "week");
  status.days.filter((d) => d.date >= status.weekStart).forEach((d) => row.appendChild(dayTile(d)));
  wk.appendChild(row);
  wk.appendChild(el("p", "note", "Tap a day to open its worksheets."));
  app.appendChild(wk);

  // extra practice, any time
  const pr = el("button", "sheetcard");
  pr.style.setProperty("--c", SUBJECT_COLOR.spelling);
  const prl = el("div");
  prl.appendChild(el("b", null, "Review old words"));
  prl.appendChild(el("span", "st", "10 spelling words from earlier lists. Just for practice."));
  pr.appendChild(prl);
  pr.appendChild(el("span", "go", "Start"));
  pr.addEventListener("click", () => { pr.disabled = true; startPractice(); });
  app.appendChild(pr);

  // history grid: columns are weeks, rows are Monday to Sunday
  const hist = el("div", "card");
  hist.appendChild(el("span", "eyebrow", "Daily worksheets"));
  const wrap = el("div", "gridwrap");
  const grid = el("div", "grid");
  const labels = ["", "M", "", "W", "", "F", "", "S"];
  labels.forEach((t) => grid.appendChild(el("div", "lbl", t)));
  for (let i = 0; i < status.days.length; i += 7) {
    const week = status.days.slice(i, i + 7);
    const first = week[0].date;
    const showMonth = i === 0 || monthShort(first) !== monthShort(status.days[i - 7].date);
    grid.appendChild(el("div", "lbl", showMonth ? monthShort(first) : ""));
    week.forEach((d) => {
      const sq = el("button", `sq ${classFor(d)}`);
      sq.type = "button";
      sq.title = `${shortDate(d.date)}: ${label(d)}`;
      sq.setAttribute("aria-label", sq.title);
      if (d.state === "future" || d.state === "none") sq.disabled = true;
      else sq.addEventListener("click", () => (location.hash = `#/day/${d.date}`));
      grid.appendChild(sq);
    });
  }
  wrap.appendChild(grid);
  hist.appendChild(wrap);
  const legend = el("div", "legend");
  [["var(--done)", "Both done"], ["linear-gradient(135deg, var(--done) 0 50%, var(--todo) 50% 100%)", "One done"],
   ["var(--todo)", "Still to do"], ["var(--todo-soft)", "Missed"], ["var(--none)", "No worksheet"]].forEach(([c, t]) => {
    const sp = el("span"); const i = el("i"); i.style.background = c; sp.appendChild(i); sp.appendChild(document.createTextNode(t)); legend.appendChild(sp);
  });
  hist.appendChild(legend);
  app.appendChild(hist);
  requestAnimationFrame(() => { wrap.scrollLeft = wrap.scrollWidth; });
}

function statTile(n, labelText, sub) {
  const t = el("div", "stat");
  const big = el("div", "big", String(n));
  big.appendChild(el("small", null, n === 1 ? "Day" : "Days"));
  t.appendChild(big);
  t.appendChild(el("div", "label", labelText));
  if (sub) t.appendChild(el("div", "sub", sub));
  return t;
}

function classFor(d) {
  if (d.state === "future") return "future";
  return `s-${d.state}${d.editable ? "" : " closed"}`;
}
function label(d) {
  return { done: "both done", half: "one of two done", missed: d.editable ? "still to do" : "missed", none: "no worksheet", future: "" }[d.state];
}

function dayTile(d) {
  const b = el("button", `daytile ${classFor(d)}${d.date === status.today ? " today" : ""}`);
  b.type = "button";
  b.appendChild(el("span", "dow", dowShort(d.date)));
  b.appendChild(el("span", "dnum", dayNum(d.date)));
  b.setAttribute("aria-label", `${prettyDate(d.date)}: ${label(d)}`);
  if (d.state === "future" || d.state === "none") b.disabled = true;
  else b.addEventListener("click", () => (location.hash = `#/day/${d.date}`));
  return b;
}

// ---------- one day ----------
async function dayView(date) {
  if (!status) status = await api("status");
  const d = status.days.find((x) => x.date === date) || { offered: {}, done: {}, editable: false };
  clear(app);
  const head = el("header", "top");
  const tools = el("div", "toolrow");
  const back = el("a", "backlink", "Back to the week");
  back.href = "#/";
  tools.appendChild(back);
  head.appendChild(tools);
  const tr = el("div", "titlerow");
  tr.appendChild(el("h1", null, prettyDate(date)));
  head.appendChild(tr);
  head.appendChild(el("p", "note", d.editable
    ? (date === status.today ? "Today's worksheets." : `Still open. Finish before ${status.cutoff} to keep the streak.`)
    : "This week is closed. You can look, but not change answers."));
  app.appendChild(head);

  for (const subject of ["english", "math", "spelling"]) {
    const c = el("button", "sheetcard");
    c.style.setProperty("--c", SUBJECT_COLOR[subject]);
    const left = el("div");
    left.appendChild(el("b", null, SUBJECT_NAME[subject]));
    const st = el("span", "st", "Loading.");
    left.appendChild(st);
    c.appendChild(left);
    const go = el("span", "go", "");
    c.appendChild(go);
    app.appendChild(c);
    if (!d.offered || !d.offered[subject]) { st.textContent = "No worksheet that day."; c.disabled = true; continue; }
    c.addEventListener("click", () => (location.hash = `#/${subject}/${date}`));
    api(`sheet/${subject}/${date}`).then((sheet) => {
      if (subject === "spelling") return spellingStatus(sheet, st, go);
      const n = sheet.set.questions.length;
      const answered = sheet.responses.filter(Boolean).length;
      if (sheet.completed) {
        const r = sheet.result;
        st.textContent = `Done. Score ${r.score} out of ${r.total}${r.leapTotal ? `, new ground ${r.leapRight} of ${r.leapTotal}` : ""}.`;
        go.textContent = "Look back";
      } else if (!sheet.editable) {
        st.textContent = answered ? `Stopped after ${answered} of ${n}.` : "Not done.";
        go.textContent = "Look";
      } else {
        st.textContent = answered ? `${answered} of ${n} answered.` : `${n} questions.`;
        go.textContent = answered ? "Keep going" : "Start";
      }
    }).catch((e) => { st.textContent = e.message; });
  }

  // The daily paper. Separate from the streak and the day colours.
  if (d.offered && d.offered.news) {
    const c = el("button", "sheetcard");
    c.style.setProperty("--c", SUBJECT_COLOR.news);
    const left = el("div");
    left.appendChild(el("b", null, "Kids Tech Times"));
    const st = el("span", "st", "Loading.");
    left.appendChild(st);
    c.appendChild(left);
    const go = el("span", "go", "");
    c.appendChild(go);
    app.appendChild(c);
    c.addEventListener("click", () => (location.hash = `#/news/${date}`));
    api(`news/${date}`).then((p) => {
      if (p.read === p.total) { st.textContent = `All ${p.total} stories read. ${p.right} of ${p.total} questions right.`; go.textContent = "Look back"; }
      else if (!p.editable) { st.textContent = `${p.read} of ${p.total} stories read.`; go.textContent = "Read"; }
      else { st.textContent = p.read ? `${p.read} of ${p.total} stories read.` : `${p.total} stories today.`; go.textContent = p.read ? "Keep reading" : "Read"; }
    }).catch((e) => { st.textContent = e.message; });
  }
}

function spellingStatus(sheet, st, go) {
  const n = sheet.set.words.length;
  const started = sheet.attempts.some((a) => a && a.length);
  if (sheet.completed) {
    st.textContent = `Done. ${sheet.result.score} of ${sheet.result.total} right on the first try.`;
    go.textContent = "Look back";
  } else if (!sheet.editable) {
    st.textContent = started ? "Not finished." : "Not done.";
    go.textContent = "Look";
  } else {
    st.textContent = started ? "Started. Keep going." : `${n} words.`;
    go.textContent = started ? "Keep going" : "Start";
  }
}
