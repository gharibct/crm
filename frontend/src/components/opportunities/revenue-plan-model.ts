import type { ConfigBundle } from "@/lib/api/config";
import type { LineItem, RevenueRow } from "@/lib/api/opportunities";

// Split revenue (decisions 2026-12-17, docs/REQUIREMENTS.md "Revenue planning"): builds one line's schedule in one
// go, either
// - Recurring: one milestone type, a frequency (monthly / quarterly / half-yearly / yearly, by financial year), a From
//   date (the first row is the end of the period holding it) and a number of periods; the line is split evenly, each row dated at its period's end; the dates and
//   amounts can then be edited; or
// - Milestone-based: the line's own milestones, each with its own milestone type and a % of the line or an amount;
//   it starts from the line's current schedule when it has one, else empty; rows are added n at a time, blank.
// The description is not shown or entered (user, 2026-12-17): a new row is stored as "<milestone type> MMM-YY" from its
// revenue date; a row loaded from the current schedule keeps the description it has.
// The API replaces the line's projected rows with them (Recognized rows stay).

export type RevenueModel = "recurring" | "milestones";
export type Frequency = "monthly" | "quarterly" | "half-yearly" | "yearly";
export type SplitBy = "pct" | "amount";

export const FREQUENCY_MONTHS: Record<Frequency, number> = { monthly: 1, quarterly: 3, "half-yearly": 6, yearly: 12 };
export const FREQUENCY_UNIT: Record<Frequency, string> = { monthly: "months", quarterly: "quarters", "half-yearly": "half-years", yearly: "years" };

/** `description`: only on a milestone loaded from the current schedule, kept as it is (hidden). */
export type Milestone = { key: string; typeId: string; date: string; pct: string; amount: string; description?: string };
export type RecurringSetup = { from: string; frequency: Frequency; count: string }; // from: YYYY-MM-DD
export type PlannedRow = { key: string; typeId: string; revenue_date: string; amount: number; description?: string };
export type RowEdit = { revenue_date?: string; amount?: string };

export const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export const cents = (x: number) => Math.round(x * 100) / 100;
const pad = (n: number) => String(n).padStart(2, "0");
let seq = 0;
export const newKey = () => `m${++seq}`;

function daysIn(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate(); // month 1-12
}

export function monthEnd(iso: string): string {
  const [y, m] = iso.split("-").map(Number);
  return `${y}-${pad(m)}-${pad(daysIn(y, m))}`;
}

/** Moved by whole months; a month-end stays a month-end (as the API's revenue_planning.add_months). */
export function addMonths(iso: string, months: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const last = daysIn(year, month);
  const day = d === daysIn(y, m) ? last : Math.min(d, last);
  return `${year}-${pad(month)}-${pad(day)}`;
}

/** "Mar-27": the month of a revenue date, as row descriptions carry it. */
export function monthTag(iso: string): string {
  const [y, m] = iso.split("-").map(Number);
  return y && m ? `${MONTH_NAMES[m - 1]}-${pad(y % 100)}` : "";
}

/** The financial year's first month (1-12): of the year holding `iso`, else any set-up year, else January. */
function fyStartMonth(cfg: ConfigBundle | undefined, iso: string): number {
  const years = cfg?.financial_years ?? [];
  const fy = years.find((f) => f.start_date <= iso && iso <= f.end_date) ?? years[0];
  return fy ? Number(fy.start_date.slice(5, 7)) : 1;
}

/** End of the period holding `month` (YYYY-MM): the month itself, or the financial quarter, half or year. */
export function periodEnd(cfg: ConfigBundle | undefined, month: string, frequency: Frequency): string {
  const first = `${month}-01`;
  const step = FREQUENCY_MONTHS[frequency];
  const m = Number(month.slice(5, 7));
  const offset = (m - fyStartMonth(cfg, first) + 12) % 12; // months since the financial year started
  const last = (Math.floor(offset / step) + 1) * step - 1; // the period's last month, counted the same way
  return monthEnd(addMonths(first, last - offset));
}

/** `total` in `n` even parts (cents); the rounding goes on the last. */
export function splitEven(total: number, n: number): number[] {
  if (n <= 0) return [];
  const part = Math.floor((total / n) * 100) / 100;
  const out = Array.from({ length: n }, () => part);
  out[n - 1] = cents(total - part * (n - 1));
  return out;
}

/** What Split revenue may schedule on a line: its value less its Recognized rows (those stay). */
export function schedulable(line: LineItem | undefined, rows: RevenueRow[]): number {
  if (!line) return 0;
  const booked = rows.filter((r) => r.line_item_id === line.id && r.status === "Recognized").reduce((s, r) => s + r.amount, 0);
  return Math.max(cents(line.line_value - booked), 0);
}

/** The line's rows that Split revenue replaces (everything but Recognized), by date. */
export function replaceable(lineId: string, rows: RevenueRow[]): RevenueRow[] {
  return rows
    .filter((r) => r.line_item_id === lineId && r.status !== "Recognized")
    .sort((a, b) => a.revenue_date.localeCompare(b.revenue_date) || a.sr_no - b.sr_no);
}

export function periodCount(setup: RecurringSetup): number {
  const n = Math.floor(Number(setup.count));
  return Number.isFinite(n) && n > 0 ? Math.min(n, 120) : 0;
}

// --- Recurring ---------------------------------------------------------------------------------------------------

/** The even rows before the user's edits, all of the one milestone type. */
export function buildRecurring(setup: RecurringSetup, typeId: string, total: number, cfg: ConfigBundle | undefined): PlannedRow[] {
  const n = periodCount(setup);
  if (!n || !setup.from) return [];
  const first = periodEnd(cfg, setup.from.slice(0, 7), setup.frequency);
  const step = FREQUENCY_MONTHS[setup.frequency];
  return splitEven(total, n).map((amount, k) => ({ key: `r${k}`, typeId, revenue_date: addMonths(first, k * step), amount }));
}

/** The recurring rows as they will be saved: the even rows with the user's edits. */
export function recurringRows(built: PlannedRow[], edits: Record<string, RowEdit>): PlannedRow[] {
  return built.map((r) => {
    const e = edits[r.key] ?? {};
    return {
      ...r,
      revenue_date: e.revenue_date ?? r.revenue_date,
      amount: e.amount === undefined ? r.amount : e.amount.trim() === "" ? NaN : Number(e.amount),
    };
  });
}

// --- Milestone-based ---------------------------------------------------------------------------------------------

export const pctTotal = (milestones: Milestone[]) => cents(milestones.reduce((s, m) => s + (Number(m.pct) || 0), 0));

/** Each milestone's amount: typed (Amount), or its % of the line (%); a full 100% schedules the whole line, the
 *  rounding on the last milestone. */
export function milestoneAmounts(milestones: Milestone[], splitBy: SplitBy, total: number): number[] {
  if (splitBy === "amount") return milestones.map((m) => (m.amount.trim() === "" ? NaN : Number(m.amount)));
  const amounts = milestones.map((m) => cents((total * (Number(m.pct) || 0)) / 100));
  if (amounts.length && pctTotal(milestones) === 100) {
    amounts[amounts.length - 1] = cents(total - amounts.slice(0, -1).reduce((s, a) => s + a, 0));
  }
  return amounts;
}

/** Each milestone's % of the line: typed (%), or its amount over the line (Amount). */
export function milestonePercents(milestones: Milestone[], splitBy: SplitBy, total: number): number[] {
  if (splitBy === "pct") return milestones.map((m) => Number(m.pct) || 0);
  return milestones.map((m) => (total > 0 ? cents(((Number(m.amount) || 0) / total) * 100) : 0));
}

/** Switching % / Amount keeps the values: the side shown becomes what is typed. */
export function switchSplit(milestones: Milestone[], from: SplitBy, to: SplitBy, total: number): Milestone[] {
  if (from === to) return milestones;
  const amounts = milestoneAmounts(milestones, from, total);
  const pcts = milestonePercents(milestones, from, total);
  return milestones.map((m, k) => ({
    ...m,
    amount: Number.isFinite(amounts[k]) ? String(amounts[k]) : "",
    pct: String(pcts[k]),
  }));
}

/** "Split Line Amount equally": the line evenly over the milestones, in the side being typed. */
export function equalSplit(milestones: Milestone[], splitBy: SplitBy, total: number): Milestone[] {
  const parts = splitBy === "pct" ? splitEven(100, milestones.length) : splitEven(total, milestones.length);
  return milestones.map((m, k) => (splitBy === "pct" ? { ...m, pct: String(parts[k]) } : { ...m, amount: String(parts[k]) }));
}

/** "<milestone type> MMM-YY": the description a new split row is saved with. */
export const rowDescription = (typeLabel: string, date: string) => [typeLabel, monthTag(date)].filter(Boolean).join(" ");

/** `n` blank milestones, to be filled in. */
export const blankMilestones = (n: number): Milestone[] =>
  Array.from({ length: n }, () => ({ key: newKey(), typeId: "", date: "", pct: "", amount: "" }));

/** Where Milestone-based starts: the line's current schedule (each row's type, date and description, typed as
 *  amounts so nothing is rounded), or no milestones when the line has none. */
export function startMilestones(current: RevenueRow[]): { milestones: Milestone[]; splitBy: SplitBy } {
  if (!current.length) return { splitBy: "pct", milestones: [] };
  return {
    splitBy: "amount",
    milestones: current.map((r) => ({
      key: newKey(), typeId: r.revenue_type_id ?? "", date: r.revenue_date, pct: "", amount: String(r.amount), description: r.description ?? undefined,
    })),
  };
}
