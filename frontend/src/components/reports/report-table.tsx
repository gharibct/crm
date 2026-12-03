"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp } from "lucide-react";

import type { ReportColumn, ReportRow } from "@/lib/api/analytics";
import { opportunitiesHref } from "@/lib/api/opportunities";
import { formatDayMonYear } from "@/lib/format-date";
import { formatMoney, formatPct } from "@/lib/money";
import { cn } from "@/lib/utils";

// The rows-and-columns table of a report, shared by the report viewer and the Funnel & Performance Matrix detail
// grid. The report API returns every row (up to 5,000), so searching and sorting run in the browser.

const NUMERIC = ["money", "count", "pct", "number"];
export const isNumeric = (c: ReportColumn) => NUMERIC.includes(c.kind);

export type ReportSort = { key: string; dir: 1 | -1 } | null;

export function cell(c: ReportColumn, v: ReportRow[string]) {
  if (v === null || v === undefined || v === "") return c.kind === "money" || c.kind === "pct" ? "N/A" : "—";
  if (c.kind === "money") return formatMoney(Number(v));
  if (c.kind === "pct") return formatPct(Number(v), 1);
  if (c.kind === "number") return Number(v).toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (c.kind === "date") return formatDayMonYear(String(v));
  return String(v);
}

const isEmpty = (v: ReportRow[string]) => v === null || v === undefined || v === "";

/** Empty values sort last in either direction; numbers by value, everything else by text (dates are ISO). */
function compare(c: ReportColumn, a: ReportRow[string], b: ReportRow[string]): number {
  if (isEmpty(a) || isEmpty(b)) return Number(isEmpty(a)) - Number(isEmpty(b));
  return isNumeric(c) ? Number(a) - Number(b) : String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
}

/** The rows matching the search term, in the chosen sort order. */
export function filterAndSort(columns: ReportColumn[], rows: ReportRow[], term: string, sort: ReportSort): ReportRow[] {
  const t = term.trim().toLowerCase();
  const kept = t ? rows.filter((row) => columns.some((c) => cell(c, row[c.key]).toLowerCase().includes(t))) : rows;
  const col = sort && columns.find((c) => c.key === sort.key);
  if (!sort || !col) return kept;
  return [...kept].sort((x, y) => {
    // Empty values stay last whichever way the column sorts.
    if (isEmpty(x[col.key]) || isEmpty(y[col.key])) return compare(col, x[col.key], y[col.key]);
    return compare(col, x[col.key], y[col.key]) * sort.dir;
  });
}

/** Click a header to sort ascending, again for descending, again to clear. */
export const nextSort = (s: ReportSort, key: string): ReportSort => (s?.key !== key ? { key, dir: 1 } : s.dir === 1 ? { key, dir: -1 } : null);

export function ReportGrid({
  columns,
  rows,
  sort,
  onSort,
}: {
  columns: ReportColumn[];
  rows: ReportRow[];
  sort: ReportSort;
  onSort: (key: string) => void;
}) {
  const router = useRouter();
  return (
    <section aria-label="Report rows" className="overflow-hidden rounded-card border border-glass-line bg-glass-card shadow-card backdrop-blur-[var(--blur-card)]">
      <div className="grid-scroll overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left">
              {columns.map((c, j) => {
                const dir = sort?.key === c.key ? sort.dir : 0;
                return (
                  <th key={c.key} aria-sort={dir === 1 ? "ascending" : dir === -1 ? "descending" : "none"} className={cn("px-3 py-2.5 font-semibold whitespace-nowrap", j === 0 && "pl-4", isNumeric(c) && "text-right")}>
                    <button type="button" onClick={() => onSort(c.key)} className={cn("inline-flex items-center gap-1 hover:text-ink", isNumeric(c) && "flex-row-reverse")}>
                      {c.label}
                      {dir === 1 ? <ArrowUp className="size-3" aria-hidden /> : dir === -1 ? <ArrowDown className="size-3" aria-hidden /> : null}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => {
              const href = row._link ?? (row._drill ? opportunitiesHref(row._drill) : undefined);
              return (
                <tr key={i} className={cn("border-t border-line-soft hover:bg-table-row-hover", href && "cursor-pointer")} onClick={href ? () => router.push(href) : undefined}>
                  {columns.map((c, j) => (
                    <td key={c.key} className={cn("px-3 py-2.5", j === 0 && "pl-4", isNumeric(c) && "text-right tabular-nums")}>
                      {j === 0 && href ? (
                        <Link href={href} className="font-semibold text-ink hover:underline" onClick={(e) => e.stopPropagation()}>{cell(c, row[c.key])}</Link>
                      ) : (
                        cell(c, row[c.key])
                      )}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
