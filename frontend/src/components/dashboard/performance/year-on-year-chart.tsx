import { EmptyState } from "@/components/forms/empty-state";
import type { PerformanceDashboard } from "@/lib/api/analytics";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { Legend, Panel } from "../shared/parts";

const HEIGHT = 170;

/** Closed Won per quarter, previous FY beside the selected one, and the gap against the same
 *  stretch of last year. */
export function YearOnYearChart({ d }: { d: PerformanceDashboard }) {
  const fyLabel = d.quarterly[0]?.label.split(" ").slice(1).join(" ") ?? "";
  const prevLabel = d.previous_fy_label;
  const booked = d.kpis.find((k) => k.key === "booked")?.value ?? 0;
  const prev = d.previous_quarterly;
  const max =
    Math.max(
      ...d.quarterly.map((q) => q.value),
      ...prev.map((q) => q.value),
      0.01,
    ) * 1.1;
  const px = (v: number) => Math.round((v / max) * HEIGHT);
  const diff = d.previous_to_date === null ? null : booked - d.previous_to_date;

  return (
    <Panel
      aria-label="Bookings vs last year"
      title="Bookings vs last year"
      subtitle={
        prevLabel
          ? `Closed won by quarter, ${prevLabel} compared with ${fyLabel}`
          : "Closed won by quarter"
      }
    >
      {!prevLabel ? (
        <EmptyState>No previous financial year is configured.</EmptyState>
      ) : (
        <>
          {diff !== null ? (
            <div className="mb-3">
              <div
                className={cn(
                  "text-[22px] font-bold tabular-nums",
                  diff < 0 ? "text-danger" : "text-success",
                )}
              >
                {diff < 0 ? `−${formatMoney(-diff)}` : `+${formatMoney(diff)}`}
              </div>
              <div className="text-xs text-ink-muted tabular-nums">
                vs same period last year ({formatMoney(d.previous_to_date)})
              </div>
            </div>
          ) : null}
          <div
            className="flex items-end gap-4 border-b border-field-border px-1"
            style={{ height: HEIGHT + 24 }}
          >
            {d.quarterly.map((q, i) => {
              const last = prev[i]?.value ?? 0;
              const future = !q.is_past && !q.is_current && !q.value;
              return (
                <div
                  key={q.key}
                  className="flex min-w-0 flex-1 items-end justify-center gap-1.5"
                >
                  {[
                    {
                      value: last,
                      cls: "bg-perf-prior",
                      fy: prevLabel,
                      empty: false,
                    },
                    {
                      value: q.value,
                      cls: "bg-perf-met",
                      fy: fyLabel,
                      empty: future,
                    },
                  ].map((bar) => (
                    <div
                      key={bar.cls}
                      className="flex w-full max-w-9 flex-col items-center gap-1"
                    >
                      <span className="text-[11px] text-ink-muted tabular-nums">
                        {bar.empty ? "—" : formatMoney(bar.value)}
                      </span>
                      <span
                        className={cn("w-full", bar.cls)}
                        style={{ height: px(bar.value) }}
                        title={`${bar.fy} ${formatMoney(bar.value)}`}
                      />
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
          <div className="flex gap-4 px-1 pt-2">
            {d.quarterly.map((q) => (
              <div
                key={q.key}
                className="min-w-0 flex-1 text-center text-[13px] font-semibold text-ink"
              >
                {q.label.split(" ")[0]}
              </div>
            ))}
          </div>
          <div className="mt-3.5">
            <Legend
              items={[
                [prevLabel, "bg-perf-prior"],
                [fyLabel, "bg-perf-met"],
              ]}
            />
          </div>
        </>
      )}
    </Panel>
  );
}
