"use client";

import type { FunnelMatrix, MatrixCell, MatrixRow } from "@/lib/api/analytics";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

const EMPTY: MatrixCell = { count: 0, value: 0 };
const NUM = "px-3 py-2 text-right tabular-nums whitespace-nowrap";

const rowTone = (kind: MatrixRow["kind"]) =>
  kind === "grand" ? "border-t-2 border-line bg-brand-wash font-semibold text-ink" : kind === "subtotal" ? "bg-glass-soft font-semibold text-ink" : "text-ink-body";

/** The pivot: one line per salesperson and funnel bucket (or one combined line), a count and a USD value per period,
 *  subtotals per salesperson and a grand total. Empty cells show a dash so gaps are easy to see. */
export function PivotTable({ m }: { m: FunnelMatrix }) {
  const columns = [...m.periods.map((p) => ({ key: p.key, label: p.label })), { key: "total", label: "Total" }];
  const cellOf = (r: MatrixRow, key: string) => (key === "total" ? r.total : (r.cells[key] ?? EMPTY));
  // The salesperson's name is shown once per block, on its first line.
  const seen = new Set<string>();
  return (
    <div className="grid-scroll overflow-x-auto">
      <table className="w-full min-w-max text-sm">
        <thead>
          <tr className="text-left">
            <th rowSpan={2} className="sticky left-0 z-10 bg-surface px-4 py-2 font-semibold">Salesperson</th>
            <th rowSpan={2} className="px-3 py-2 font-semibold">Funnel</th>
            {columns.map((c) => (
              <th key={c.key} colSpan={2} className={cn("border-l border-line px-3 pt-2 pb-1 text-center font-semibold whitespace-nowrap", c.key === "total" && "bg-brand-wash")}>
                {c.label}
              </th>
            ))}
          </tr>
          <tr className="text-xs text-ink-muted">
            {columns.map((c) => (
              <HeadPair key={c.key} total={c.key === "total"} currency={m.reporting_currency} />
            ))}
          </tr>
        </thead>
        <tbody>
          {m.pivot.map((r, i) => {
            const first = r.kind === "row" && !seen.has(r.owner);
            if (r.kind === "row") seen.add(r.owner);
            return (
              <tr key={i} className={cn("border-t border-line-soft", rowTone(r.kind))}>
                <td className="sticky left-0 z-10 bg-surface px-4 py-2 whitespace-nowrap">{first || r.kind !== "row" ? r.owner : ""}</td>
                <td className="px-3 py-2 whitespace-nowrap">{r.bucket}</td>
                {columns.map((c) => (
                  <PairCells key={c.key} cell={cellOf(r, c.key)} total={c.key === "total"} />
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function HeadPair({ total, currency }: { total: boolean; currency: string }) {
  return (
    <>
      <th className={cn("border-l border-line px-3 pb-2 text-right font-medium", total && "bg-brand-wash")}>Deals</th>
      <th className={cn("px-3 pb-2 text-right font-medium", total && "bg-brand-wash")}>{currency}</th>
    </>
  );
}

function PairCells({ cell, total }: { cell: MatrixCell; total: boolean }) {
  const empty = cell.count === 0;
  return (
    <>
      <td className={cn(NUM, "border-l border-line-soft", total && "bg-brand-wash/60", empty && "text-ink-muted")}>{empty ? "–" : cell.count}</td>
      <td className={cn(NUM, total && "bg-brand-wash/60", empty && "text-ink-muted")}>{empty ? "–" : formatMoney(cell.value)}</td>
    </>
  );
}
