import Link from "next/link";

import type { Bucket, QuarterForecast } from "@/lib/api/analytics";
import { initiativesHref } from "@/lib/api/initiatives";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { Legend, Panel, attainmentTone, opportunities } from "../shared/parts";

const HEIGHT = 196; // px of the tallest column

const SEGMENTS = [
  ["won", "Closed won", "bg-forecast-won"],
  ["commit", "Commit", "bg-forecast-commit"],
  ["best_case", "Best case", "bg-forecast-best"],
  ["pipeline", "Pipeline", "bg-forecast-pipeline"],
] as const;

/** Bookings vs target per quarter: Closed Won plus open pipeline by forecast category, stacked.
 *  Selecting a column sets the close-quarter filter. */
export function QuarterChart({
  quarters,
  selected,
  onPick,
  noCloseDate,
}: {
  quarters: QuarterForecast[];
  selected: number | null;
  onPick: (quarter: number) => void;
  noCloseDate: Bucket;
}) {
  const total = (q: QuarterForecast) =>
    q.won + q.commit + q.best_case + q.pipeline;
  const max =
    Math.max(...quarters.map((q) => Math.max(total(q), q.target ?? 0)), 0.01) *
    1.05;
  const px = (v: number) => Math.round((v / max) * HEIGHT);

  return (
    <Panel
      aria-label="Bookings vs target by quarter"
      title="Bookings vs target by quarter"
      subtitle="Closed won plus open pipeline by forecast category · select a quarter to filter"
    >
      <div className="flex h-[236px] items-end gap-4 border-b border-field-border px-1">
        {quarters.map((q, i) => (
          <button
            key={q.key}
            type="button"
            aria-pressed={selected === i + 1}
            onClick={() => onPick(i + 1)}
            className={cn(
              "flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5 rounded-t-md pt-1 transition-colors hover:bg-table-row-alt",
              selected === i + 1 && "bg-table-row-hover",
            )}
          >
            <span className="text-xs font-semibold text-ink tabular-nums">
              {formatMoney(total(q))}
            </span>
            <span
              className="flex w-full max-w-[72px] flex-col-reverse"
              style={{ height: px(total(q)) }}
            >
              {SEGMENTS.map(([key, label, cls]) =>
                q[key] > 0 ? (
                  <span
                    key={key}
                    title={`${label} ${formatMoney(q[key])}`}
                    className={cls}
                    style={{ height: px(q[key]) }}
                  />
                ) : null,
              )}
            </span>
          </button>
        ))}
      </div>
      <div className="flex gap-4 px-1 pt-2">
        {quarters.map((q) => {
          const ratio = q.target
            ? (q.is_past ? q.won : q.won + q.commit) / q.target
            : null;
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
              {ratio !== null ? (
                <div
                  className={cn(
                    "text-xs font-semibold tabular-nums",
                    attainmentTone(ratio, 0.85),
                  )}
                >
                  {Math.round(ratio * 100)}%{" "}
                  {q.is_past ? "attained" : "won + commit"}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      <div className="mt-3.5">
        <Legend items={SEGMENTS.map(([, label, cls]) => [label, cls])} />
      </div>
      {noCloseDate.count ? (
        <p className="mt-2 text-xs text-ink-muted">
          <Link
            href={initiativesHref(noCloseDate.drill)}
            className="hover:underline"
          >
            {`${opportunities(noCloseDate.count, "open")} (${formatMoney(noCloseDate.value)}) without an expected close date ${noCloseDate.count === 1 ? "is" : "are"} not in any quarter.`}
          </Link>
        </p>
      ) : null}
    </Panel>
  );
}
