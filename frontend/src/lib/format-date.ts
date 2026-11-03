const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// "2026-09-18" -> "18-Sep-2026". Formatted by hand from the ISO date (or the
// date part of an ISO timestamp) so it doesn't depend on the browser locale,
// or shift a day by parsing a date-only string as UTC.
export function formatDayMonYear(iso: string): string {
  const [year, month, day] = iso.slice(0, 10).split("-");
  return `${day}-${MONTHS[Number(month) - 1] ?? month}-${year}`;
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

/** "6-Nov-2026 · 10:00 AM" in local time. */
export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${formatDayMonYear(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`)} · ${formatTime(iso)}`;
}
