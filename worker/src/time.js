// Date rules. Everything runs on New York time, because that is where the
// 5 AM sets are generated and where the Sunday email goes out.

export const TZ = "America/New_York";
// The Sunday summary task fires at 7:52 PM ET. After that the week is closed.
export const CUTOFF_HOUR = 19;
export const CUTOFF_MINUTE = 52;

function parts(now) {
  const f = new Intl.DateTimeFormat("en-US", {
    timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  const o = {};
  for (const p of f.formatToParts(now)) o[p.type] = p.value;
  return o;
}

// "YYYY-MM-DD" for the current day in New York.
export function todayET(now = new Date()) {
  const p = parts(now);
  return `${p.year}-${p.month}-${p.day}`;
}

export function minutesNowET(now = new Date()) {
  const p = parts(now);
  return Number(p.hour) * 60 + Number(p.minute);
}

// Plain calendar arithmetic on "YYYY-MM-DD" strings, done in UTC so no
// daylight-saving shift can move a date.
export function addDays(iso, n) {
  const [y, m, d] = iso.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

// 0 = Monday ... 6 = Sunday
export function weekdayMon0(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

export function mondayOf(iso) {
  return addDays(iso, -weekdayMon0(iso));
}

// True once this week's Sunday cutoff has passed.
export function weekClosed(now = new Date()) {
  const today = todayET(now);
  return weekdayMon0(today) === 6 &&
    minutesNowET(now) >= CUTOFF_HOUR * 60 + CUTOFF_MINUTE;
}

// A date can still be worked on if it is in the current Monday-to-Sunday
// week, is not in the future, and the Sunday cutoff has not passed.
export function isEditable(date, now = new Date()) {
  const today = todayET(now);
  if (date > today) return false;
  if (date < mondayOf(today)) return false;
  return !weekClosed(now);
}
