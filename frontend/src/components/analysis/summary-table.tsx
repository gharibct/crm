"use client";

import { Card } from "@/components/shared/glass-kit";
import { EmptyState } from "@/components/forms/empty-state";
import type { AnalysisSummary, Facet, SummaryRow } from "@/lib/api/analysis";
import { formatPct } from "@/lib/money";
import { cn } from "@/lib/utils";
import { SoftSwitch } from "./soft-switch";

const QUARTERS = ["Q1", "Q2", "Q3", "Q4"];

/** What the table reads of a summary (Sales Insights' and Lead Insights' share it; leads have no targets). */
type SummaryShape = Pick<AnalysisSummary, "group_by" | "group_label" | "rows" | "quarter_totals" | "total"> & {
  has_targets?: boolean;
};

function pctTone(pct: number | null) {
  if (pct === null) return "text-ink-muted";
  return pct >= 90 ? "text-success-strong" : pct >= 50 ? "text-warning" : "text-danger";
}

/** Breakdown by one filter group: Q1..Q4, Total and share (as the sample, user decision 2026-12-11; no trend), a
 *  Total line, and for won value by a target dimension the target overlay. Selecting a row filters the page to it. */
export function SummaryTable({
  s,
  groups,
  format,
  onGroupBy,
  onPick,
  picked,
}: {
  s: SummaryShape;
  groups: Facet[];
  format: (n: number) => string;
  onGroupBy: (key: string) => void;
  onPick: (row: SummaryRow) => void;
  picked: string[];
}) {
  const th = "px-2.5 py-2.5 text-xs font-medium whitespace-nowrap text-ink-muted first:pl-6 last:pr-6";
  const td = "border-b border-line px-2.5 py-2.5 align-middle first:pl-6 last:pr-6";
  return (
    <Card
      className="p-0 sm:p-0"
      title={<span className="block px-5 pt-5 sm:px-6 sm:pt-6">Summary by</span>}
      aside={
        <div className="px-5 pt-5 pb-4 sm:px-6 sm:pt-6">
          <SoftSwitch
            label="Summary by"
            options={groups.map((g) => ({ value: g.key, label: g.label }))}
            value={s.group_by}
            onChange={onGroupBy}
            className="justify-end"
          />
        </div>
      }
    >
      {s.rows.length === 0 ? (
        <div className="px-6 pb-6">
          <EmptyState>Nothing matches these filters.</EmptyState>
        </div>
      ) : (
        <div className="overflow-x-auto pb-2">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="text-left">
                <th className={th}>{s.group_label}</th>
                {QUARTERS.map((q) => (
                  <th key={q} className={cn(th, "text-right")}>
                    {q}
                  </th>
                ))}
                <th className={cn(th, "text-right")}>Total</th>
                <th className={cn(th, "w-44")}>Share of total</th>
                {s.has_targets ? (
                  <>
                    <th className={cn(th, "text-right")}>Target</th>
                    <th className={cn(th, "text-right")}>Achieved</th>
                    <th className={cn(th, "text-right")}>Gap to target</th>
                  </>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {s.rows.map((r) => {
                const others = r.value === "__others__";
                const on = picked.includes(r.value);
                return (
                  <tr
                    key={r.value}
                    onClick={others ? undefined : () => onPick(r)}
                    className={cn(!others && "cursor-pointer hover:[&>td]:bg-brand-wash/70", on && "[&>td]:bg-brand-wash")}
                  >
                    <td className={cn(td, "font-medium text-ink")}>{r.label}</td>
                    {r.quarters.map((v, i) => (
                      <td key={i} className={cn(td, "text-right tabular-nums", !v && "text-ink-muted")}>
                        {v ? format(v) : "—"}
                      </td>
                    ))}
                    <td className={cn(td, "text-right font-semibold tabular-nums")}>{format(r.total)}</td>
                    <td className={td}>
                      {r.share === null ? (
                        <span className="text-xs text-ink-muted">n/a</span>
                      ) : (
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 flex-1 overflow-hidden rounded-pill bg-brand-wash">
                            <div className="h-full rounded-pill bg-forecast-commit" style={{ width: `${Math.min(r.share, 100)}%` }} />
                          </div>
                          <span className="w-12 text-right text-xs text-ink-muted tabular-nums">{r.share.toFixed(1)}%</span>
                        </div>
                      )}
                    </td>
                    {s.has_targets ? (
                      <>
                        <td className={cn(td, "text-right tabular-nums")}>{r.target === null ? "—" : format(r.target)}</td>
                        <td className={cn(td, "text-right tabular-nums", pctTone(r.achievement_pct))}>{formatPct(r.achievement_pct)}</td>
                        <td className={cn(td, "text-right tabular-nums", (r.variance ?? 0) < 0 ? "text-danger" : "text-ink")}>
                          {r.variance === null ? "—" : format(r.variance)}
                        </td>
                      </>
                    ) : null}
                  </tr>
                );
              })}
              <tr className="[&>td]:border-b-0 [&>td]:font-semibold">
                <td className={cn(td, "text-ink")}>Total</td>
                {s.quarter_totals.map((v, i) => (
                  <td key={i} className={cn(td, "text-right tabular-nums")}>
                    {v ? format(v) : "—"}
                  </td>
                ))}
                <td className={cn(td, "text-right tabular-nums")}>{format(s.total)}</td>
                <td className={cn(td, "text-xs text-ink-muted")}>100%</td>
                {s.has_targets ? <td className={td} colSpan={3} /> : null}
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
