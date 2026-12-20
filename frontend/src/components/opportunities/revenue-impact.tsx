"use client";

import * as React from "react";
import { ArrowRight, Loader2, RotateCcw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { ApiError } from "@/lib/api/client";
import { useRevenueImpactPreview, type LineItemInput, type RevenueAdjust, type RevenueImpact } from "@/lib/api/opportunities";
import { formatDayMonYear } from "@/lib/format-date";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";

import { FormSection } from "./record-parts";

// Revenue impact (decision 2026-12-17, docs/REQUIREMENTS.md "Revenue planning"): when a new expected close date or a
// line's new value moves the revenue people entered, the proposal is shown before saving. Projected rows dated after
// today move by whole months; a line's projected rows scale with its value. The user may change each new date and
// amount, then save (the record and the revenue commit together) or cancel; there is no "save without revenue".
// Drawers and the Edit page show it live below the fields (`useLiveImpact`); Change stage keeps it as its second step.
// Recognized rows are shown for context and never change. Designed by dev (docs/UI_REDESIGN.md register).

export type ImpactEdits = Record<string, { date: string; amount: string }>;

export function initialEdits(impact: RevenueImpact): ImpactEdits {
  return Object.fromEntries(impact.rows.filter((r) => r.editable).map((r) => [r.id, { date: r.new_date, amount: String(r.new_amount) }]));
}

const amountOf = (v: string) => (v.trim() === "" ? NaN : Number(v));

/** Row and line problems, for inline errors (Apply is never disabled). */
export function impactProblems(impact: RevenueImpact, edits: ImpactEdits, currency = "") {
  const rows: Record<string, string> = {};
  for (const r of impact.rows) {
    const e = edits[r.id];
    if (!e) continue;
    if (!e.date) rows[r.id] = "Select a date.";
    else if (!Number.isFinite(amountOf(e.amount)) || amountOf(e.amount) < 0) rows[r.id] = "Enter an amount (0 or more).";
  }
  const lines: Record<string, string> = {};
  for (const l of impact.lines) {
    const total = lineTotal(impact, edits, l.line_item_id);
    if (total > l.new_value + 0.001)
      lines[l.line_item_id] = `Line ${l.line_number}'s revenue (${formatMoney(total, currency, false)}) would exceed its value (${formatMoney(l.new_value, currency, false)}): reduce a row.`;
  }
  return { rows, lines, any: Object.keys(rows).length + Object.keys(lines).length > 0 };
}

function lineTotal(impact: RevenueImpact, edits: ImpactEdits, lineId: string): number {
  const line = impact.lines.find((l) => l.line_item_id === lineId);
  const listed = impact.rows
    .filter((r) => r.line_item_id === lineId)
    .reduce((s, r) => s + (r.editable ? amountOf(edits[r.id]?.amount ?? "") || 0 : r.old_amount), 0);
  return Math.round(((line?.other_total ?? 0) + listed) * 100) / 100;
}

export function confirmedRows(impact: RevenueImpact, edits: ImpactEdits): RevenueAdjust[] {
  return impact.rows.filter((r) => r.editable).map((r) => ({ id: r.id, revenue_date: edits[r.id].date, amount: amountOf(edits[r.id].amount) }));
}

function summary(impact: RevenueImpact): string {
  const parts: string[] = [];
  if (impact.months) {
    const n = Math.abs(impact.months);
    parts.push(`Projected revenue dated after today moves ${n} month${n === 1 ? "" : "s"} ${impact.months > 0 ? "later" : "earlier"}.`);
  }
  if (impact.lines.some((l) => l.old_value !== l.new_value)) parts.push("A line's projected revenue changes in proportion to its new value.");
  return parts.join(" ");
}

export function RevenueImpactPanel({ impact, edits, onChange, currency, showErrors }: {
  impact: RevenueImpact; edits: ImpactEdits; onChange: (e: ImpactEdits) => void; currency: string; showErrors: boolean;
}) {
  const money = (v: number) => formatMoney(v, currency, false);
  const problems = showErrors ? impactProblems(impact, edits, currency) : { rows: {}, lines: {} as Record<string, string> };
  const set = (id: string, patch: Partial<ImpactEdits[string]>) => onChange({ ...edits, [id]: { ...edits[id], ...patch } });

  // "Keep the existing dates" (user, 2026-12-18): a close-date change may leave the schedule's dates alone. It only
  // concerns the dates; amounts always follow a line's new value. Ticked while every row the shift moves is back on
  // its old date; unticking restores the proposed dates.
  const moved = impact.rows.filter((r) => r.editable && r.old_date !== r.new_date);
  const keepDates = moved.length > 0 && moved.every((r) => edits[r.id]?.date === r.old_date);
  const setKeepDates = (keep: boolean) =>
    onChange({ ...edits, ...Object.fromEntries(moved.map((r) => [r.id, { ...edits[r.id], date: keep ? r.old_date : r.new_date }])) });

  return (
    <div className="space-y-3">
      <p className="text-sm text-ink-body">{summary(impact)} Review the new dates and amounts; change any that should differ.</p>
      {moved.length ? (
        <label className="flex cursor-pointer items-center gap-2.5 rounded-control border border-brand-border bg-brand-wash px-3 py-2.5 text-sm font-semibold text-brand">
          <Checkbox className="size-5 border-brand bg-surface" checked={keepDates} onCheckedChange={(v) => setKeepDates(v === true)} />
          Keep the existing revenue dates
          <span className="ml-1 font-normal text-ink-body">Leave the revenue dates as they are; amounts still follow the line value.</span>
        </label>
      ) : null}
      {impact.lines.map((l) => {
        const rows = impact.rows.filter((r) => r.line_item_id === l.line_item_id);
        const total = lineTotal(impact, edits, l.line_item_id);
        const lineError = (problems.lines as Record<string, string>)[l.line_item_id];
        return (
          <section key={l.line_item_id} aria-label={`Line ${l.line_number}`} className={cn("rounded-control border", lineError ? "border-danger" : "border-line")}>
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-line-soft px-3 py-2 text-sm">
              <span className="font-semibold text-ink">Line {l.line_number} · {l.description}</span>
              <span className="text-ink-muted tabular-nums">
                Value {l.old_value === l.new_value ? money(l.new_value) : `${money(l.old_value)} → ${money(l.new_value)}`}
              </span>
              <span className={cn("ml-auto tabular-nums", lineError ? "font-semibold text-danger" : "text-ink-muted")}>
                Scheduled {money(total)}
                {l.other_total ? ` (incl. ${money(l.other_total)} unchanged)` : ""}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] table-fixed text-sm">
                <colgroup>
                  <col />
                  <col className="w-[30%]" />
                  <col className="w-[30%]" />
                  <col className="w-12" />
                </colgroup>
                <thead>
                  <tr className="text-left text-xs font-semibold text-ink-muted">
                    <th className="px-3 pt-2 pb-1">Milestone</th>
                    <th className="px-2 pt-2 pb-1">Revenue date</th>
                    <th className="px-2 pt-2 pb-1">Amount</th>
                    <th><span className="sr-only">Reset</span></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const e = edits[r.id];
                    const rowError = (problems.rows as Record<string, string>)[r.id];
                    const edited = !!e && (e.date !== r.new_date || amountOf(e.amount) !== r.new_amount);
                    return (
                      <tr key={r.id} className={cn("border-t border-line-soft", !r.editable && "text-ink-muted")}>
                        <td className="px-3 py-1.5 align-top">
                          <div className="truncate font-medium" title={r.description ?? ""}>{r.description || "—"}</div>
                          <div className="text-xs text-ink-muted">{r.editable ? r.revenue_type : `${r.status} · stays as booked`}</div>
                          {rowError ? <p className="text-xs font-medium text-danger">{rowError}</p> : null}
                        </td>
                        <td className="px-2 py-1.5 align-top">
                          {r.editable ? (
                            <div className="flex items-center gap-1.5">
                              <span className="shrink-0 text-xs text-ink-muted tabular-nums">{formatDayMonYear(r.old_date)}</span>
                              <ArrowRight aria-hidden className="size-3 shrink-0 text-ink-muted" />
                              <Input aria-label={`New date for ${r.description ?? "the row"}`} aria-invalid={rowError && !e.date ? true : undefined} type="date" className="h-9 min-w-0" value={e.date} onChange={(ev) => set(r.id, { date: ev.target.value })} />
                            </div>
                          ) : (
                            <span className="tabular-nums">{formatDayMonYear(r.old_date)}</span>
                          )}
                        </td>
                        <td className="px-2 py-1.5 align-top">
                          {r.editable ? (
                            <div className="flex items-center gap-1.5">
                              <span className="shrink-0 text-xs text-ink-muted tabular-nums">{money(r.old_amount)}</span>
                              <ArrowRight aria-hidden className="size-3 shrink-0 text-ink-muted" />
                              <Input aria-label={`New amount for ${r.description ?? "the row"}`} aria-invalid={rowError && e.date ? true : undefined} type="number" min={0} step="0.01" className="h-9 min-w-0 text-right" value={e.amount} onChange={(ev) => set(r.id, { amount: ev.target.value })} />
                            </div>
                          ) : (
                            <span className="tabular-nums">{money(r.old_amount)}</span>
                          )}
                        </td>
                        <td className="py-1.5 align-top">
                          {edited ? (
                            <Button type="button" variant="ghost" size="icon-sm" aria-label="Back to the proposed values" title="Back to the proposed values" onClick={() => set(r.id, { date: r.new_date, amount: String(r.new_amount) })}>
                              <RotateCcw className="size-3.5" />
                            </Button>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {lineError ? <p className="border-t border-line-soft px-3 py-2 text-xs font-medium text-danger">{lineError}</p> : null}
          </section>
        );
      })}
    </div>
  );
}

/** The panel's state and the Apply check, for a dialog or a step. Mount it per preview (`key={impact.stamp}`), so a
 *  new preview starts from its proposal. `apply` returns the confirmed rows, or null after warning. */
export function useImpactConfirm(impact: RevenueImpact) {
  const banner = usePageBanner();
  const [edits, setEdits] = React.useState<ImpactEdits>(() => initialEdits(impact));
  const [showErrors, setShowErrors] = React.useState(false);
  const apply = (): RevenueAdjust[] | null => {
    if (impactProblems(impact, edits).any) {
      setShowErrors(true);
      banner.showWarning("Check the highlighted revenue rows.");
      return null;
    }
    return confirmedRows(impact, edits);
  };
  return { edits, setEdits, showErrors, apply };
}

// --- Live impact (drawers and the Edit page, user decision 2026-12-17) ---------------------------------------------
// The proposal is shown below the fields being changed, refreshed as they change, and saved with them by the one Save:
// no confirmation popup.

export type ImpactRequest = { expected_close_date?: string | null; line_items?: LineItemInput[] };
export type LiveImpact = ReturnType<typeof useLiveImpact>;

/** The revenue `request` would move, checked shortly after the user stops typing. Edits to the proposal are kept
 *  until a new proposal replaces them. `confirm()` on Save: the rows to send, null when nothing moves, or false
 *  (warned) while the check runs or when a row needs fixing. */
export function useLiveImpact(oppId: string, request: ImpactRequest | null) {
  const banner = usePageBanner();
  const key = request ? JSON.stringify(request) : "";
  const settled = useDebouncedValue(key, 400);
  const query = useRevenueImpactPreview(oppId, settled);
  const current = !!key && settled === key;
  const impact = current && !query.isFetching ? query.data : undefined;
  const ready = !key || (current && query.isSuccess && !query.isFetching);
  const id = impact ? `${impact.stamp}|${settled}` : "";
  const [state, setState] = React.useState<{ id: string; edits: ImpactEdits }>({ id: "", edits: {} });
  const edits = state.id === id ? state.edits : impact ? initialEdits(impact) : {};
  const [showErrors, setShowErrors] = React.useState(false);
  const confirm = (): { rows: RevenueAdjust[]; stamp: string } | null | false => {
    if (!key) return null;
    if (!ready || !impact) {
      banner.showWarning(query.isError ? "The revenue impact could not be checked: retry it below." : "The revenue impact is still being checked: save again in a moment.");
      return false;
    }
    if (!impact.rows.some((r) => r.editable)) return null;
    if (impactProblems(impact, edits).any) {
      setShowErrors(true);
      banner.showWarning("Check the highlighted revenue rows.");
      requestAnimationFrame(() => document.getElementById("revenue-impact")?.scrollIntoView({ block: "center", behavior: "smooth" }));
      return false;
    }
    return { rows: confirmedRows(impact, edits), stamp: impact.stamp };
  };
  return {
    active: !!key,
    impact,
    loading: !!key && !ready && !query.isError,
    error: current && query.isError ? query.error : null,
    edits,
    setEdits: (e: ImpactEdits) => setState({ id, edits: e }),
    showErrors,
    confirm,
    refetch: () => void query.refetch(),
  };
}

/** The "Revenue impact" card under the fields being changed; nothing while no revenue can move. */
export function LiveImpactSection({ live, currency, n, idPrefix }: { live: LiveImpact; currency: string; n?: number; idPrefix: string }) {
  const box = React.useRef<HTMLDivElement>(null);
  // While the proposal is recalculated the section shrinks to "Checking…" and the page scrolls away from it: when the
  // new rows arrive, bring the grid back into view (user, 2026-12-18). `nearest` leaves it alone when already visible.
  const rows = live.impact?.rows.some((r) => r.editable) ?? false;
  React.useEffect(() => {
    if (rows) box.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [live.impact, rows]);
  if (!live.active) return null;
  return (
    <div id="revenue-impact" ref={box} className="scroll-mt-4 scroll-mb-4">
      <FormSection
        n={n}
        idPrefix={idPrefix}
        title="Revenue impact"
        note="How the revenue schedule follows this change. It is saved with it; change any new date or amount first."
        aside={live.loading ? <Loader2 aria-label="Checking" className="size-4 animate-spin text-ink-muted" /> : null}
      >
        {live.error ? (
          <div className="flex flex-wrap items-center gap-3 text-sm text-danger">
            {live.error instanceof ApiError ? live.error.message : "The revenue impact could not be checked."}
            <Button type="button" variant="outline" size="sm" onClick={live.refetch}>Retry</Button>
          </div>
        ) : !live.impact ? (
          <p className="text-sm text-ink-muted">Checking the revenue schedule…</p>
        ) : !live.impact.rows.some((r) => r.editable) ? (
          <p className="text-sm text-ink-muted">No revenue rows move with this change.</p>
        ) : (
          <RevenueImpactPanel impact={live.impact} edits={live.edits} onChange={live.setEdits} currency={currency} showErrors={live.showErrors} />
        )}
      </FormSection>
    </div>
  );
}
