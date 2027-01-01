// The reading screen. Shows the story, asks the phone to listen, and colours
// the words as matcher.js decides they were read.
import { Reading } from "./matcher.js";
import { story } from "./story.js";

const $ = (id) => document.getElementById(id);
const phone = window.Phone; // provided by the Android app (MainActivity.kt)
const mb = (n) => Math.round(n / 1e6);

let reading, spans, listening = false, model = { state: "starting" }, problem = null;
const notes = [];

function begin() {
  reading = new Reading(story.paragraphs);
  const box = $("story");
  box.replaceChildren();
  spans = [];
  let para = -1, p;
  for (const w of reading.words) {
    if (w.para !== para) { p = document.createElement("p"); box.append(p); para = w.para; }
    const s = document.createElement("span");
    s.className = "w";
    s.textContent = w.text;
    p.append(s, " ");
    spans.push(s);
  }
  draw();
}

const plain = (i) => reading.words[i].text.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, "");

function draw() {
  const now = reading.stuck ?? reading.goBack;
  const again = reading.restart;
  spans.forEach((s, i) => {
    s.className = "w" + (reading.skipped.has(i) ? " skipped" : i < reading.preview ? " read" : "")
      + (again && i >= again.from && i < again.to ? " again" : "")
      + (i === now ? " stuck" : i === reading.preview && !reading.done ? " next" : "");
  });
  const at = spans[Math.min(now ?? reading.preview, spans.length - 1)].getBoundingClientRect();
  if (listening && (at.bottom > innerHeight - 230 || at.top < 60)) scrollBy({ top: at.top - innerHeight * 0.3, behavior: "smooth" });

  const main = $("main"), ready = model.state === "ready";
  main.classList.toggle("on", listening);
  main.disabled = ["starting", "loading", "checking"].includes(model.state) || (ready && reading.done);
  main.textContent = { missing: "Download speech model", downloading: "Pause download", failed: "Try again", ready: listening ? "Stop" : "Start reading" }[model.state] || "Loading";
  $("skip").classList.toggle("hidden", !reading.canSkip);
  $("meter").classList.toggle("hidden", !listening);
  $("dl").classList.toggle("hidden", model.state !== "downloading");
  $("finish").classList.toggle("hidden", !reading.done);
  $("status").textContent = statusText(now);
}

function statusText(now) {
  if (problem) return problem;
  switch (model.state) {
    case "missing": return `The speech model needs to be downloaded once (${mb(model.total)} MB). Use Wi-Fi.`;
    case "downloading": $("dl").value = model.done / model.total; return `Downloading ${mb(model.done)} of ${mb(model.total)} MB. Keep the app open.`;
    case "checking": return "Checking the download.";
    case "failed": return model.message;
    case "starting": case "loading": return "Loading the speech model.";
  }
  if (reading.done) return "Finished.";
  if (now !== null) {
    const { from, to } = reading.restart;
    const words = reading.words.slice(from, to + 1).map((w) => w.text).join(" ").replace(/[.,!?]+$/, "");
    return `Start again from here: "${words}"${reading.canSkip ? ". Or skip the word." : ""}`;
  }
  return listening ? "Listening. Read out loud." : "Tap Start reading, then read the story out loud.";
}

function heard(m) {
  if (reading.done) return;
  if (!m.final) { reading.hearPartial(m.text); draw(); return; }
  const r = reading.hearBlock(m.text);
  if (m.text) addNote(m, r);
  if (reading.done) {
    phone.stop();
    const list = (xs) => [...xs].map(plain).join(", ");
    $("finishText").textContent = (reading.missed.size ? `Words that stopped you: ${list(reading.missed.keys())}.` : "No words stopped you.")
      + (reading.skipped.size ? ` Skipped: ${list(reading.skipped)}.` : "");
  }
  draw();
}

function addNote(m, r) {
  const stop = r.missed !== null ? `Stopped at "${plain(r.missed)}" (try ${reading.tries}), heard "${r.heardAs || "nothing"}"` : r.tried ? "" : "Ignored: did not sound like the story";
  const line = `${m.text} [${(m.audioMs / 1000).toFixed(1)} s of sound, ${m.tookMs} ms to work out]`;
  notes.push(stop ? `${line}\n   ${stop}` : line);
  const li = document.createElement("li");
  li.append(line);
  if (stop) { const d = document.createElement("div"); d.className = "stop"; d.textContent = stop; li.append(d); }
  $("log").append(li);
}

window.fromPhone = (m) => {
  if (m.type === "level") {
    $("meter").classList.toggle("speech", m.speech);
    $("meter").firstElementChild.style.width = `${Math.min(100, Math.sqrt(m.value) * 110)}%`;
    return;
  }
  if (m.type === "text") return heard(m);
  if (m.type === "model") model = m;
  if (m.type === "listening") { listening = true; problem = null; }
  if (m.type === "stopped") { listening = false; problem = m.error; }
  draw();
};

$("main").addEventListener("click", () => {
  if (model.state === "missing" || model.state === "failed") { phone.download(); return; }
  if (model.state === "downloading") { phone.pauseDownload(); return; }
  if (listening) phone.stop(); else phone.listen();
});
$("skip").addEventListener("click", () => {
  const word = plain(reading.stuck);
  if (reading.skip()) notes.push(`   Skipped "${word}"`);
  draw();
});
$("again").addEventListener("click", () => { notes.push("--- read again ---"); begin(); scrollTo({ top: 0 }); });
$("copy").addEventListener("click", () => { phone.copy(notes.join("\n") || "No notes yet."); $("copy").textContent = "Copied"; setTimeout(() => ($("copy").textContent = "Copy test notes"), 1500); });

$("headline").textContent = story.headline;
begin();
phone.ready();
