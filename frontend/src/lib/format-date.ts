const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// "2026-09-18" -> "18 Sep 2026". Formatted by hand from the ISO date (or the
// date part of an ISO timestamp) so it doesn't depend on the browser locale,
// or shift a day by parsing a date-only string as UTC.
export function formatDayMonYear(iso: string): string {
  const [year, month, day] = iso.slice(0, 10).split("-");
  return `${Number(day)} ${MONTHS[Number(month) - 1] ?? month} ${year}`;
}

// Date-time values (activities) are shown in the viewer's local time, unlike the
// date-only values above. "14:05" -> "2:05 PM"; "2026-11-06T10:00" -> "6 Nov".
export function formatTime(iso: string): string {
  const d = new Date(iso);
  const h = d.getHours();
  return `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

export function formatDayMon(iso: string): string {
  const d = new Date(iso);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/** "6 Nov 2026 · 10:00 AM" in local time. */
export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${formatDayMonYear(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`)} · ${formatTime(iso)}`;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function localIso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Local calendar date `days` from today, as "YYYY-MM-DD" (due presets, Yesterday). */
export function isoDaysFromToday(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return localIso(d);
}

/** The coming Monday (never today), as "YYYY-MM-DD": the "Next week" due preset. */
export function nextMondayIso(): string {
  const d = new Date();
  d.setDate(d.getDate() + (((8 - d.getDay()) % 7) || 7));
  return localIso(d);
}

/** "2026-11-05" -> "Thu 5 Nov". */
export function formatWeekdayDayMon(iso: string): string {
  const [y, m, day] = iso.slice(0, 10).split("-").map(Number);
  const d = new Date(y, m - 1, day);
  return `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

const WEEKDAYS_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "2026-12-03" -> "Thursday". */
export function formatWeekday(iso: string): string {
  const [y, m, day] = iso.slice(0, 10).split("-").map(Number);
  return WEEKDAYS_LONG[new Date(y, m - 1, day).getDay()];
}

/** "2026-12-03" -> "Thursday, 3 December 2026" (Home header). */
export function formatLongDate(iso: string): string {
  const [y, m, day] = iso.slice(0, 10).split("-").map(Number);
  return `${formatWeekday(iso)}, ${day} ${MONTHS_LONG[m - 1]} ${y}`;
}

/** "just now", "12 min ago", "3 h ago", "2 days ago"; past 30 days the date ("6 Nov 2026"). Local time. */
export function formatTimeAgo(iso: string, now: number = Date.now()): string {
  const mins = Math.floor((now - new Date(iso).getTime()) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  if (days <= 30) return `${days} day${days === 1 ? "" : "s"} ago`;
  const d = new Date(iso);
  return formatDayMonYear(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`);
}
