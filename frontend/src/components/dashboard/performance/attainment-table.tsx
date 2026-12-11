import type * as React from "react";

import { ExportButton } from "@/components/forms/export-button";
import type { AttainmentRow } from "@/lib/api/analytics";
import type { ExportColumn } from "@/lib/export";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { Card, Legend, Person, ROW, SoWhat, SortTh, TD, pct } from "@/components/shared/glass-kit";

const EXPORT_COLUMNS: ExportColumn<AttainmentRow>[] = [
  { header: "Salesperson", value: (u) => u.label },
  { header: "Detail", value: (u) => u.sub },
  { header: "Target (USD)", value: (u) => u.target, money: true },
  { header: "L0 (USD)", value: (u) => u.booked - u.booked_l0x, money: true },
  { header: "L0-X (USD)", value: (u) => u.booked_l0x, money: true },
  { header: "Total booked (USD)", value: (u) => u.booked, money: true },
  { header: "Attainment %", value: (u) => (u.target ? Math.round((u.booked / u.target) * 100) : null) },
  { header: "Won", value: (u) => u.won },
  { header: "Lost", value: (u) => u.lost },
  { header: "Win rate %", value: (u) => (u.won + u.lost ? pct(u.won, u.won + u.lost) : null) },
  { header: "Avg deal (USD)", value: (u) => u.avg_deal, money: true },
];

/** Zone 3: bookings against each salesperson's own target (targets are never added together). Salespeople only:
 *  the By reporting manager tab was removed (user decision 2026-12-02). Sorted by attainment; a row opens its
 *  closed deals. */
export function AttainmentTable({
  people,
  selected,
  onPick,
  empty,
}: {
  people: AttainmentRow[];
  selected: string | null;
  onPick: (row: AttainmentRow) => void;
  empty: React.ReactNode;
}) {
  const att = (u: AttainmentRow) => (u.target ? (u.booked / u.target) * 100 : null);
  const units = [...people].sort((a, b) => (att(b) ?? -1) - (att(a) ?? -1));
  const scale = Math.max(100, ...units.map((u) => att(u) ?? 0)) * 1.05;
  const top = units.find((u) => att(u) != null);

  return (
    <Card
      aria-labelledby="who-h"
      className="col-span-full px-0 pb-4 sm:px-0"
      title={<span id="who-h" className="px-5 sm:px-6">Attainment</span>}
      subtitle={
        <span className="block px-5 sm:px-6">
          Bookings against each salesperson&apos;s own target · targets are not added together ·
          select a row to see its deals
        </span>
      }
      aside={
        <span className="flex flex-wrap items-center gap-3 pr-5 sm:pr-6">
          <Legend items={[["bg-forecast-won", "Met target"], ["bg-perf-below", "Below target"], ["tick", "100%"]]} />
          <ExportButton size="sm" title="Attainment by salesperson" columns={EXPORT_COLUMNS} rows={() => units} disabled={!units.length} />
        </span>
      }
    >
      {units.length ? (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1000px] table-fixed border-collapse text-sm">
              <colgroup>
                <col className="w-[20%]" />
                <col className="w-[9%]" />
                <col className="w-[9%]" />
                <col className="w-[9%]" />
                <col className="w-[9%]" />
                <col className="w-[18%]" />
                <col className="w-[9%]" />
                <col className="w-[7%]" />
                <col className="w-[8%]" />
                <col className="w-[2%]" />
              </colgroup>
              <thead className="border-b border-line">
                <tr>
                  <SortTh label="Salesperson" />
                  <SortTh label="Target" right />
                  <SortTh label="L0" right />
                  <SortTh label="L0-X" right />
                  <SortTh label="Total" right />
                  <SortTh label="Attainment" />
                  <SortTh label="Won / lost" right />
                  <SortTh label="Win rate" right />
                  <SortTh label="Avg deal" right />
                  <th className="first:pl-6 last:pr-6" />
                </tr>
              </thead>
              <tbody>
                {units.map((u) => {
                  const a = att(u);
                  const on = selected === `person:${u.key}`;
                  const pick = () => u.key && onPick(u);
                  return (
                    <tr
                      key={u.key || "none"}
                      tabIndex={0}
                      onClick={pick}
                      onKeyDown={(e) => e.key === "Enter" && pick()}
                      className={cn(ROW, on && "[&>td]:bg-info-soft")}
                    >
                      <td className={TD}>
                        <Person name={u.label} sub={u.sub} />
                      </td>
                      <td className={cn(TD, "text-right tabular-nums")}>{formatMoney(u.target)}</td>
                      <td className={cn(TD, "text-right tabular-nums")}>{formatMoney(u.booked - u.booked_l0x)}</td>
                      <td className={cn(TD, "text-right tabular-nums")}>{formatMoney(u.booked_l0x)}</td>
                      <td className={cn(TD, "text-right font-semibold text-ink tabular-nums")}>{formatMoney(u.booked)}</td>
                      <td className={TD}>
                        <div className="flex items-center gap-3">
                          <span
                            title={a == null ? "No target" : `${Math.round(a)}% of ${formatMoney(u.target)}`}
                            className="relative h-3 flex-1 rounded-xs bg-bar-track"
                          >
                            {u.booked ? (
                              <i
                                className={cn("absolute inset-y-0 left-0 rounded-xs", a != null && a < 100 ? "bg-perf-below" : "bg-forecast-won")}
                                style={{ width: `${Math.min(((a ?? 0) / scale) * 100, 100).toFixed(1)}%` }}
                              />
                            ) : null}
                            <span aria-hidden className="absolute -top-1 -bottom-1 w-0 border-l-2 border-ink" style={{ left: `${((100 / scale) * 100).toFixed(1)}%` }} />
                          </span>
                          <span
                            className={cn(
                              "w-11 text-right text-sm font-semibold tabular-nums",
                              a == null ? "font-normal text-ink-muted" : a >= 100 ? "text-success-strong" : "text-ink",
                            )}
                          >
                            {a == null ? "N/A" : `${Math.round(a)}%`}
                          </span>
                        </div>
                      </td>
                      <td className={cn(TD, "text-right tabular-nums")}>
                        {u.won} / {u.lost}
                      </td>
                      <td className={cn(TD, "text-right tabular-nums")}>{u.won + u.lost ? `${pct(u.won, u.won + u.lost)}%` : "N/A"}</td>
                      <td className={cn(TD, "text-right tabular-nums")}>{u.avg_deal == null ? "N/A" : formatMoney(u.avg_deal)}</td>
                      <td className={TD} />
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {top ? (
            <div className="px-5 sm:px-6">
              <SoWhat>
                <b>{top.label}</b> leads at {Math.round(att(top) ?? 0)}% of target.
              </SoWhat>
            </div>
          ) : null}
        </>
      ) : (
        empty
      )}
    </Card>
  );
}
