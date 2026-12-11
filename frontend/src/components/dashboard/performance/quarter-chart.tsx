import type { PerformanceDashboard } from "@/lib/api/analytics";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { Card, Legend, pct } from "@/components/shared/glass-kit";

/** Zone 1: L0 + L0-X per quarter, stacked (this year beside last year's total), each quarter against its own target.
 *  Selecting a quarter opens its closed deals in the panel. */
export function BookingsByQuarter({
  d,
  selected,
  onPick,
  className,
}: {
  d: PerformanceDashboard;
  selected: number | null;
  onPick: (q: number) => void;
  className?: string;
}) {
  const qs = d.quarterly.map((q, i) => ({ q, ly: d.previous_quarterly[i]?.value ?? 0 }));
  const max = Math.max(1, ...qs.map(({ q, ly }) => Math.max(q.value, ly, q.target ?? 0))) * 1.12;
  const h = (v: number) => `${((v / max) * 100).toFixed(2)}%`;
  const started = qs.filter(({ q }) => q.is_past || q.is_current);
  const ty = started.reduce((s, x) => s + x.q.value, 0);
  const ly = started.reduce((s, x) => s + x.ly, 0);
  const thisFy = d.quarterly[0]?.label.replace(/^Q1\s*/, "") ?? "";

  return (
    <Card
      aria-labelledby="pq-h"
      className={className}
      title={<span id="pq-h">Bookings by quarter</span>}
      subtitle="L0 and L0-X vs target and last year · select a quarter to see its deals"
    >
      <div className="mb-3">
        <Legend
          items={[
            ["bg-forecast-won", `${thisFy} L0`],
            ["bg-forecast-won-x", `${thisFy} L0-X`],
            ["bg-perf-below", "L0 in progress"],
            ...(d.previous_fy_label ? ([["bg-forecast-pipeline", d.previous_fy_label]] as [string, string][]) : []),
            ["target", "Target"],
          ]}
        />
      </div>
      {/* Plot / baseline / labels are three shared rows (subgrid): a quarter whose labels wrap ("vs last year")
          keeps the same plot height, so all four baselines stay on one line (UX 2026-11-23). */}
      <div className="grid flex-1 grid-cols-4 grid-rows-[1fr_auto_auto] gap-x-2 pt-2">
        {qs.map(({ q, ly: last }, i) => {
          const n = i + 1;
          const on = selected === n;
          const fut = !q.is_past && !q.is_current;
          const att = q.target ? pct(q.value, q.target) : null;
          const status = fut ? "Not started" : att == null ? "No target" : q.is_past ? `${att}% attained` : `${att}% so far`;
          const met = !fut && att != null && att >= 100;
          const diff = q.value - last;
          const l0x = q.value_l0x ?? 0;
          const share = (v: number) => (q.value ? `${((v / q.value) * 100).toFixed(2)}%` : "0%");
          return (
            <button
              key={q.key}
              type="button"
              aria-pressed={on}
              onClick={() => onPick(n)}
              title={[`${thisFy}: ${formatMoney(q.value)} (L0 ${formatMoney(q.value - l0x)}, L0-X ${formatMoney(l0x)})`, d.previous_fy_label && `${d.previous_fy_label}: ${formatMoney(last)}`, q.target && `Target: ${formatMoney(q.target)}`]
                .filter(Boolean)
                .join("\n")}
              className={cn("row-span-3 grid grid-rows-subgrid rounded-card px-1 pt-1.5 pb-2 transition-colors", on ? "bg-info-soft" : "hover:bg-brand-wash")}
            >
              <div className="relative mt-[22px] min-h-[170px]">
                {fut ? null : (
                  <div
                    className="absolute inset-x-0 text-center text-xs font-semibold text-ink tabular-nums"
                    style={{ bottom: `calc(${h(Math.max(q.value, q.target ?? 0))} + 6px)` }}
                  >
                    {formatMoney(q.value)}
                  </div>
                )}
                <div className="absolute bottom-0 left-1/2 flex h-full -translate-x-1/2 items-end gap-1">
                  {d.previous_fy_label ? (
                    <i className="block w-5 rounded-t-md bg-forecast-pipeline transition-[height] duration-500" style={{ height: h(last) }} />
                  ) : null}
                  <div className="flex w-11 flex-col-reverse overflow-hidden rounded-t-md transition-[height] duration-500" style={{ height: h(q.value) }}>
                    <i className={cn("block w-full", q.is_current ? "bg-perf-below" : "bg-forecast-won")} style={{ height: share(q.value - l0x) }} />
                    <i className="block w-full bg-forecast-won-x" style={{ height: share(l0x) }} />
                  </div>
                </div>
                {q.target ? (
                  <div aria-hidden className="absolute inset-x-[6%] h-0 border-t-2 border-dashed border-brand" style={{ bottom: h(q.target) }} />
                ) : null}
              </div>
              <div className="-mx-1 h-px self-end bg-table-header-border" />
              <div className="mt-2 text-center">
                <b className="block text-sm font-semibold text-ink">
                  Q{n}
                  {q.is_current ? " · now" : ""}
                </b>
                <small className="mt-px block text-xs text-ink-muted">Target {q.target ? formatMoney(q.target) : "N/A"}</small>
                <div className={cn("mt-1 text-xs font-medium", on ? "text-ink" : met ? "text-success-strong" : "text-ink-muted")}>
                  {status}
                </div>
                {d.previous_fy_label ? (
                  <span className="mt-0.5 block text-xs leading-[1.35] text-ink-muted">
                    {fut ? " " : `${diff >= 0 ? "+" : "−"}${formatMoney(Math.abs(diff))} vs last year`}
                  </span>
                ) : null}
              </div>
            </button>
          );
        })}
      </div>
      <p className="mt-3 text-xs text-ink-muted [&_b]:font-medium [&_b]:text-ink-body">
        {d.previous_fy_label ? (
          <>
            <b>
              {ty >= ly ? "+" : "−"}
              {formatMoney(Math.abs(ty - ly))}
            </b>{" "}
            vs the same quarters last year ({formatMoney(ly)}).
          </>
        ) : (
          "No previous financial year to compare with."
        )}
      </p>
    </Card>
  );
}
