// A story's words on the screen: tap one to hear it and, inside the Android app,
// read the story out loud while the words turn yellow. A missed word turns orange
// and he gets one more try. Missed again, it turns red and the reading goes on.
//
// The app (nescionesum/worksheets-android) gives the page window.Phone and sends
// news through window.fromPhone({type, ...}). Which words count as read is
// decided in matcher.js. Sound never reaches this page, only text. The missed
// words and the reading speed are saved for the Sunday email.

import { el, say } from "./util.js";
import { Reading, prepareStory } from "./matcher.js";

const phone = window.Phone;
const canListen = !!(phone && phone.listen);
const mb = (n) => Math.round(n / 1e6);

// The phone talks to whichever story is open.
let current = null;
let model = { state: "idle" };
if (canListen) window.fromPhone = (m) => { if (m.type === "model") model = m; if (current) current(m); };

const bare = (text) => text.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, "");

// save(summary) is called when he finishes, closes the bar, leaves the story or
// leaves the app. Each call replaces the last one for the same reading (same id).
export function storyReader(story, save = async () => {}) {
  const words = prepareStory(story.paragraphs);
  const body = el("article", "story");
  const spans = [];
  let p = null, para = -1;
  for (const w of words) {
    if (w.para !== para) { p = body.appendChild(el("p")); para = w.para; }
    const s = el("span", "w", w.text);
    s.addEventListener("click", () => {
      say(bare(w.text));
      s.classList.add("saying");
      setTimeout(() => s.classList.remove("saying"), 900);
    });
    spans.push(s);
    p.append(s);
    if (w.mark) p.append(el("sup", "srcmark", w.mark));
    p.append(" ");
  }
  if (!canListen) return { body, controls: null, close() {} };

  // ---------- read aloud ----------
  let reading = null, listening = false, problem = null, closed = false;
  let lastRed = null, startedAt = null, savedAt = 0;
  const notes = [];

  const controls = el("div", "toolrow");
  const open = el("button", "btn", "Read aloud");
  open.type = "button";
  controls.append(open, el("span", "note", "Tap any word to hear it."));

  const bar = el("div", "readbar");
  const status = el("p", "readstatus");
  status.setAttribute("role", "status");
  const dl = el("progress", "hidden");
  dl.max = 1;
  const row = el("div", "readrow");
  const button = (cls, text, onTap) => { const b = el("button", cls, text); b.type = "button"; b.addEventListener("click", onTap); return b; };
  const main = button("btn", "", () => {
    if (model.state === "missing" || model.state === "failed") phone.download();
    else if (model.state === "downloading") phone.pauseDownload();
    else if (listening) phone.stop();
    else if (reading.done) { begin(); notes.push("--- read again ---"); window.scrollTo({ top: 0 }); draw(); phone.listen(); }
    else phone.listen();
  });
  const copy = button("btn ghost", "Copy notes", () => {
    phone.copy(notes.join("\n") || "No notes yet.");
    copy.textContent = "Copied";
    setTimeout(() => (copy.textContent = "Copy notes"), 1500);
  });
  const shut = button("btn ghost", "Close", close);
  const meter = el("span", "meter");
  const level = meter.appendChild(el("i"));
  row.append(main, meter, copy, shut);
  bar.append(status, dl, row);

  function begin() {
    reading = new Reading(story.paragraphs);
    startedAt = new Date().toISOString(); lastRed = null; savedAt = 0;
  }
  // Saves only when something was read since the last save. A few words is not a reading.
  function keep() {
    if (!reading || reading.cursor < 10 || reading.ms === savedAt) return;
    savedAt = reading.ms;
    save({ id: startedAt, ...reading.summary() });
  }
  const onHide = () => { if (document.visibilityState === "hidden") keep(); };

  open.addEventListener("click", () => {
    closed = false;
    if (!reading || reading.done) begin();
    document.addEventListener("visibilitychange", onHide);
    current = fromPhone;
    document.body.append(bar);
    document.body.classList.add("has-readbar");
    open.disabled = true;
    draw();
    phone.ready(); // answers with the speech model's state
  });

  function close() {
    if (closed || !reading) return;
    closed = true;
    if (listening) phone.stop();
    listening = false;
    current = null;
    document.removeEventListener("visibilitychange", onHide);
    keep();
    bar.remove();
    document.body.classList.remove("has-readbar");
    open.disabled = false;
    spans.forEach((s) => (s.className = "w"));
  }

  function draw() {
    const at = reading.stuck ?? reading.goBack, again = reading.restart;
    spans.forEach((s, i) => {
      s.className = "w" + (s.classList.contains("saying") ? " saying" : "")
        + (reading.red.has(i) ? " red" : i < reading.preview ? " read" : "")
        + (again && i >= again.from && i < again.to ? " again" : "")
        + (i === at ? " stuck" : i === reading.preview && !reading.done ? " next" : "");
    });
    if (listening) {
      const box = spans[Math.min(at ?? reading.preview, spans.length - 1)].getBoundingClientRect();
      if (box.bottom > innerHeight - bar.offsetHeight - 60 || box.top < 60) window.scrollBy({ top: box.top - innerHeight * 0.3, behavior: "smooth" });
    }
    const ready = model.state === "ready";
    main.textContent = { missing: "Download", downloading: "Pause download", failed: "Try again", ready: listening ? "Stop" : reading.done ? "Read it again" : "Start reading" }[model.state] || "Loading";
    main.disabled = !["missing", "downloading", "failed", "ready"].includes(model.state);
    main.classList.toggle("is-on", listening);
    meter.classList.toggle("hidden", !listening);
    copy.classList.toggle("hidden", listening || !notes.length);
    shut.classList.toggle("hidden", listening);
    dl.classList.toggle("hidden", model.state !== "downloading");
    if (model.state === "downloading") dl.value = model.done / model.total;
    status.textContent = statusText();
  }

  function statusText() {
    if (problem) return problem;
    switch (model.state) {
      case "ready": break;
      case "missing": return `The speech model needs to be downloaded once (${mb(model.total)} MB). Use Wi-Fi.`;
      case "downloading": return `Downloading ${mb(model.done)} of ${mb(model.total)} MB. Keep the app open.`;
      case "checking": return "Checking the download.";
      case "failed": return model.message;
      default: return "Loading the speech model.";
    }
    if (reading.done) {
      const list = (xs) => [...xs].map((i) => bare(words[i].text)).join(", ");
      return "You read the whole story."
        + (reading.red.size ? ` Words to practice: ${list(reading.red)}. Tap a red word to hear it.` : " No red words.");
    }
    if (reading.restart) {
      const { from, to } = reading.restart;
      const text = words.slice(from, to + 1).map((w) => w.text).join(" ").replace(/[.,!?]+$/, "");
      return `Try once more from here: "${text}". Tap the orange word to hear it.`;
    }
    if (lastRed !== null) return `Keep going from "${bare(words[reading.cursor].text)}".`;
    return listening ? "Listening. Read out loud." : "Tap Start reading, then read the story out loud.";
  }

  function afterMove() {
    if (reading.done && listening) phone.stop();
    if (reading.done) keep();
    draw();
  }

  function fromPhone(m) {
    if (m.type === "level") {
      meter.classList.toggle("speech", m.speech);
      level.style.width = `${Math.min(100, Math.sqrt(m.value) * 110)}%`;
      return;
    }
    if (m.type === "listening") { listening = true; problem = null; }
    if (m.type === "stopped") { listening = false; problem = m.error; }
    if (m.type === "text") {
      if (reading.done) return;
      if (m.final) {
        const r = reading.hearBlock(m.text, m.audioMs);
        if (r.tried) lastRed = r.red !== null && r.cursor === r.red + 1 ? r.red : null;
        if (m.text) {
          notes.push(`${m.text} [${(m.audioMs / 1000).toFixed(1)} s of sound, ${m.tookMs} ms to work out]`);
          if (r.red !== null) notes.push(`   Red: "${bare(words[r.red].text)}", heard "${reading.stops.get(r.red).map((h) => h || "nothing").join('", then "')}"`);
          if (r.missed !== null) notes.push(`   Stopped at "${bare(words[r.missed].text)}", heard "${r.heardAs || "nothing"}"`);
          else if (!r.tried) notes.push("   Ignored: did not sound like the story");
        }
      } else reading.hearPartial(m.text);
      return afterMove();
    }
    draw();
  }

  return { body, controls, close };
}
