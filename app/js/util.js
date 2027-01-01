// Small helpers shared by every screen.

export function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
export function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); }

export function lsGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
export function lsSet(k, v) { try { localStorage.setItem(k, v); } catch { /* storage off */ } }

function toDate(iso) { const [y, m, d] = iso.split("-").map(Number); return new Date(y, m - 1, d); }
export const prettyDate = (iso) => toDate(iso).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
export const shortDate = (iso) => toDate(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
export const dowShort = (iso) => toDate(iso).toLocaleDateString(undefined, { weekday: "short" });
export const dayNum = (iso) => String(toDate(iso).getDate());
export const monthShort = (iso) => toDate(iso).toLocaleDateString(undefined, { month: "short" });

// ---------- API ----------
export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export async function api(path, body) {
  const key = lsGet("appKey") || "";
  let res;
  try {
    res = await fetch(`/api/${path}`, {
      method: body ? "POST" : "GET",
      headers: { authorization: `Bearer ${key}`, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, "No connection. Check the Wi-Fi and try again.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error || `Error ${res.status}`);
  return data;
}

// ---------- read aloud (built into Android) ----------
const SPEAKER_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H2v6h4l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a9 9 0 0 1 0 14"/></svg>';
// Inside the Android app the phone's own voice speaks (window.Phone.say). In a
// plain browser, the browser's voice does.
const phone = typeof window !== "undefined" ? window.Phone : undefined;
export const canSpeak = !!phone || (typeof window !== "undefined" && "speechSynthesis" in window);
// parts: [{text, rate}] spoken one after another. Stops anything still talking.
export function speak(parts) {
  if (!canSpeak) return;
  if (phone) { phone.say(JSON.stringify(parts)); return; }
  window.speechSynthesis.cancel();
  for (const p of parts) {
    const u = new SpeechSynthesisUtterance(p.text);
    u.lang = "en-US";
    u.rate = p.rate;
    window.speechSynthesis.speak(u);
  }
}
export function say(text) { if (text) speak([{ text, rate: 0.95 }]); }
export function stopSpeaking() { if (phone) phone.hush(); else if (canSpeak) window.speechSynthesis.cancel(); }
export function speakerButton(getText) {
  const b = el("button", "speaker");
  b.type = "button";
  b.innerHTML = SPEAKER_SVG;
  b.appendChild(el("span", null, "Listen"));
  b.addEventListener("click", () => say(getText()));
  return b;
}
