import { EmptyState } from "@/components/forms/empty-state";
import type { AttainmentRow } from "@/lib/api/analytics";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { Panel } from "../shared/parts";

export type AttainmentBy = "teams" | "people";

const TH = "px-3 py-2.5 font-bold";

/** Bookings against each team's (or salesperson's) own target; a team's target rolls up its members'
 *  salesperson targets. A row is "on pace" when its attainment is at least the page's pace (expected by
 *  today ÷ target, so uneven quarterly targets count), else the share of the period elapsed. Selecting a
 *  row filters the page by it. */
export function AttainmentTable({
  by,
  onBy,
  teams,
  people,
  pace,
  periodLabel,
  selected,
  onPick,
}: {
  by: AttainmentBy;
  onBy: (by: AttainmentBy) => void;
  teams: AttainmentRow[];
  people: AttainmentRow[];
  /** Share of the target expected by today, 0–1. */
  pace: number;
  periodLabel: string;
  selected: string | undefined;
  onPick: (key: string) => void;
}) {
  const rows = by === "teams" ? teams : people;
  const scale = Math.max(
    1,
    ...rows.map((r) => (r.target ? r.booked / r.target : 0)),
  );

  return (
    <Panel
      aria-label="Attainment"
      title={
        by === "teams" ? "Attainment by team" : "Attainment by salesperson"
      }
      subtitle={`Bookings against each ${by === "teams" ? "team" : "salesperson"}'s own target · ${periodLabel} · select a row to filter`}
      actions={
        <div
          role="tablist"
          className="flex overflow-hidden rounded-lg border border-line"
        >
          {(
            [
              ["teams", "Teams"],
              ["people", "Salespeople"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={by === key}
              onClick={() => onBy(key)}
              className={cn(
                "h-8 px-3.5 text-[13px]",
                by === key
                  ? "bg-brand font-semibold text-white"
                  : "bg-surface text-slate-700 hover:bg-table-row-hover",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      }
    >
      {!rows.length ? (
        <EmptyState>
          No closed opportunities or targets in this period.
        </EmptyState>
      ) : (
        <div className="-mx-5 -mb-5 overflow-x-auto sm:-mx-6">
          <table className="w-full min-w-[860px] border-collapse text-[13px]">
            <thead>
              <tr className="border-b border-table-head-border bg-table-head-bg text-left text-[11px] tracking-wide text-table-head-fg uppercase">
                <th className={cn(TH, "pl-6")}>
                  {by === "teams" ? "Sales team" : "Salesperson"}
                </th>
                <th className={cn(TH, "text-right")}>Target</th>
                <th className={cn(TH, "text-right")}>Booked</th>
                <th className={cn(TH, "w-[32%]")}>Attainment</th>
                <th className={cn(TH, "text-right")}>Won / lost</th>
                <th className={cn(TH, "text-right")}>Win rate</th>
                <th className={cn(TH, "pr-6 text-right")}>Avg deal</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const ratio = r.target ? r.booked / r.target : null;
                const fill =
                  ratio === null
                    ? ""
                    : ratio >= 1
                      ? "bg-perf-met"
                      : ratio >= pace
                        ? "bg-perf-progress"
                        : "bg-perf-below";
                const tone =
                  ratio === null
                    ? "text-ink-muted"
                    : ratio >= 1
                      ? "text-success"
                      : ratio >= pace
                        ? "text-brand"
                        : "text-danger";
                const pickable = Boolean(r.key);
                return (
                  <tr
                    key={r.key || "none"}
                    onClick={pickable ? () => onPick(r.key) : undefined}
                    aria-selected={selected === r.key}
                    className={cn(
                      "border-t border-table-divider text-ink",
                      pickable && "cursor-pointer hover:bg-table-row-hover",
                      selected === r.key && "bg-table-row-hover",
                    )}
                  >
                    <td className="py-2.5 pr-3 pl-6">
                      <div className="font-semibold">{r.label}</div>
                      {r.sub ? (
                        <div className="text-xs text-ink-muted">{r.sub}</div>
                      ) : null}
                    </td>
                    <td className="px-3 py-2.5 text-right text-ink-muted tabular-nums">
                      {r.target === null ? "No target" : formatMoney(r.target)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold tabular-nums">
                      {formatMoney(r.booked)}
                    </td>
                    <td className="px-3 py-2.5">
                      {ratio === null ? (
                        <span className="text-xs text-ink-muted">N/A</span>
                      ) : (
                        <div className="flex items-center gap-3">
                          <div className="relative h-2.5 flex-1 rounded-full bg-bar-track">
                            <div
                              className={cn("h-full rounded-full", fill)}
                              style={{ width: `${(ratio / scale) * 100}%` }}
                            />
                            <div
                              aria-hidden
                              className="absolute -top-1 -bottom-1 w-0.5 bg-ink"
                              style={{ left: `${(1 / scale) * 100}%` }}
                            />
                          </div>
                          <span
                            className={cn(
                              "w-11 text-right font-bold tabular-nums",
                              tone,
                            )}
                          >
                            {Math.round(ratio * 100)}%
                          </span>
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {r.won} / {r.lost}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {r.win_rate === null
                        ? "N/A"
                        : `${Math.round(r.win_rate)}%`}
                    </td>
                    <td className="py-2.5 pr-6 pl-3 text-right tabular-nums">
                      {formatMoney(r.avg_deal)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
