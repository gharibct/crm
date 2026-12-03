// Fiscal-quarter helpers for the date picker's "close date" shortcuts. The company's fiscal year runs
// April to March (docs/REQUIREMENTS.md); change FISCAL_START_MONTH here if that ever changes.
const FISCAL_START_MONTH = 4; // 1-12

function pad(n: number) {
  return String(n).padStart(2, "0");
}

/** Last day of the fiscal quarter containing `d`, plus `offset` quarters (0 = this, 1 = next), as YYYY-MM-DD. */
export function fiscalQuarterEndIso(d: Date, offset = 0): string {
  const monthsIntoYear = (d.getMonth() + 1 - FISCAL_START_MONTH + 12) % 12;
  const quarter = Math.floor(monthsIntoYear / 3) + offset;
  // Day 0 of the month after the quarter ends is the quarter's last day.
  const endMonthIndex = FISCAL_START_MONTH - 1 + (quarter + 1) * 3;
  const baseYear = d.getFullYear() - (d.getMonth() + 1 < FISCAL_START_MONTH ? 1 : 0);
  const end = new Date(baseYear, endMonthIndex, 0);
  return `${end.getFullYear()}-${pad(end.getMonth() + 1)}-${pad(end.getDate())}`;
}
