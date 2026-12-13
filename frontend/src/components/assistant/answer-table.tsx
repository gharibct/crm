"use client";

import { useRouter } from "next/navigation";

import type { AnswerTable as Table } from "@/lib/api/assistant";
import { cn } from "@/lib/utils";
import { formatValue } from "./format";

/** The rows behind the answer: at most 10 (the server cuts them), with "Showing 10 of 37" when there are more. */
export function AnswerTable({ table, currency }: { table: Table; currency: string }) {
  const router = useRouter();
  if (!table.rows.length) return null;
  const hrefOf = (row: Record<string, unknown>) => {
    const v = table.row_href_key ? row[table.row_href_key] : null;
    return typeof v === "string" && v ? v : null;
  };
  const right = (f: string) => f === "money" || f === "count" || f === "percent";
  return (
    <section className="min-w-0 rounded-card border border-glass-line bg-glass-card shadow-card">
      <div className="flex items-baseline justify-between gap-3 border-b border-line-soft px-4 py-3">
        <h3 className="text-sm font-semibold text-ink">{table.title}</h3>
        {table.total_rows > table.rows.length ? (
          <span className="text-xs text-ink-muted">
            Showing {table.rows.length} of {table.total_rows}
          </span>
        ) : null}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-ink-muted">
              {table.columns.map((c) => (
                <th key={c.key} className={cn("px-4 py-2 font-medium whitespace-nowrap", right(c.format) && "text-right")}>
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row, i) => {
              const href = hrefOf(row);
              return (
                <tr
                  key={i}
                  onClick={href ? () => router.push(href) : undefined}
                  className={cn("border-t border-line-soft", href && "cursor-pointer hover:bg-brand-wash/70")}
                >
                  {table.columns.map((c) => (
                    <td key={c.key} className={cn("px-4 py-2 text-ink", right(c.format) && "text-right tabular-nums")}>
                      {formatValue(row[c.key], c.format, currency)}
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
