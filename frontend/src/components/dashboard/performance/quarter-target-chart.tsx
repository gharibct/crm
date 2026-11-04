import type { PeriodBucket } from "@/lib/api/analytics";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { Legend, Panel } from "../shared/parts";

const HEIGHT = 170;

function status(q: PeriodBucket): { bar: string; label: string; tone: string } {
  const ratio = q.target ? q.value / q.target : null;
  const pct = ratio === null ? "" : `${Math.round(ratio * 100)}%`;
  if (!q.is_past && !q.is_current) {
    return q.value
      ? {
          bar: "bg-perf-progress",
          label: pct ? `${pct} booked early` : "Booked early",
          tone: "text-brand",
        }
      : { bar: "", label: "Not started", tone: "text-ink-muted" };
  }
  if (ratio === null)
    return {
      bar: q.is_current ? "bg-perf-progress" : "bg-perf-met",
      label: "No target",
      tone: "text-ink-muted",
    };
  if (ratio >= 1)
    return {
      bar: "bg-perf-met",
      label: `${pct} attained`,
      tone: "text-success",
    };
  if (q.is_current)
    return {
      bar: "bg-perf-progress",
      label: `${pct} so far`,
      // Within 15% of the target mid-quarter reads as a warning, further behind as danger.
      tone: ratio >= 0.85 ? "text-warning" : "text-danger",
    };
  return {
    bar: "bg-perf-below",
    label: `${pct} attained`,
    tone: "text-danger",
  };
}

/** Closed Won per quarter against that quarter's target (black line; rolled up like the headline target).
 *  Selecting a column sets the period filter. */
export function QuarterTargetChart({
  quarters,
  selected,
  onPick,
}: {
  quarters: PeriodBucket[];
  selected: number | null;
  onPick: (q: number) => void;
}) {
  const max =
    Math.max(...quarters.map((q) => Math.max(q.value, q.target ?? 0)), 0.01) *
    1.1;
  const px = (v: number) => Math.round((v / max) * HEIGHT);

  return (
    <Panel
      aria-label="Bookings vs target by quarter"
      title="Bookings vs target by quarter"
      subtitle="Closed won bookings · black line marks each quarter's target · select a quarter to focus"
    >
      <div
        className="flex gap-4 border-b border-field-border px-1"
        style={{ height: HEIGHT + 34 }}
      >
        {quarters.map((q, i) => {
          const s = status(q);
          return (
            <button
              key={q.key}
              type="button"
              aria-pressed={selected === i + 1}
              onClick={() => onPick(i + 1)}
              className={cn(
                "relative flex min-w-0 flex-1 flex-col items-center justify-end gap-1.5 rounded-t-md transition-colors hover:bg-table-row-alt",
                selected === i + 1 && "bg-brand-wash",
              )}
            >
              <span className="text-xs font-semibold text-ink tabular-nums">
                {q.value || q.is_past || q.is_current
                  ? formatMoney(q.value)
                  : "—"}
              </span>
              <span
                className={cn("w-full max-w-[72px]", s.bar)}
                style={{ height: px(q.value) }}
                title={`Booked ${formatMoney(q.value)}`}
              />
              {q.target !== null ? (
                <span
                  aria-hidden
                  className="absolute left-1/2 h-0.5 w-[min(100%,88px)] -translate-x-1/2 bg-ink"
                  style={{ bottom: px(q.target) }}
                />
              ) : null}
            </button>
          );
        })}
      </div>
      <div className="flex gap-4 px-1 pt-2">
        {quarters.map((q) => {
          const s = status(q);
          return (
            <div key={q.key} className="min-w-0 flex-1 text-center">
              <div className="truncate text-[13px] font-semibold text-ink">
                {q.label.split(" ")[0]}
                {q.is_current ? " · now" : ""}
              </div>
              <div className="text-xs text-ink-muted tabular-nums">
                {q.target === null
                  ? "No target"
                  : `Target ${formatMoney(q.target)}`}
              </div>
              <div className={cn("text-xs font-semibold tabular-nums", s.tone)}>
                {s.label}
              </div>
            </div>
          );
        })}
      </div>
      <div className="mt-3.5 flex flex-wrap items-center gap-3.5">
        <Legend
          items={[
            ["Met target", "bg-perf-met"],
            ["Below target", "bg-perf-below"],
            ["In progress", "bg-perf-progress"],
          ]}
        />
        <span className="inline-flex items-center gap-1.5 text-xs text-slate-700">
          <span aria-hidden className="h-0.5 w-3.5 bg-ink" />
          Target
        </span>
      </div>
    </Panel>
  );
}
