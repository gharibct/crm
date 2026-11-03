import { EmptyState } from "@/components/forms/empty-state";
import type { Bucket, ClosedOutcome } from "@/lib/api/analytics";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { Legend, Panel } from "../shared/parts";

function SplitBar({
  label,
  won,
  lost,
  format,
  onPick,
}: {
  label: string;
  won: number;
  lost: number;
  format: (v: number, side: ClosedOutcome) => string;
  onPick: (o: ClosedOutcome) => void;
}) {
  const total = won + lost || 1;
  const seg =
    "flex h-full min-w-0 items-center px-2.5 text-xs font-bold whitespace-nowrap text-white transition-opacity hover:opacity-90";
  return (
    <div>
      <div className="mb-1 flex justify-between text-[13px]">
        <span className="font-semibold text-ink">{label}</span>
        <span className="text-xs text-ink-muted tabular-nums">
          {Math.round((won / total) * 100)}% won
        </span>
      </div>
      <div className="flex h-7 overflow-hidden rounded-md bg-bar-track">
        {won ? (
          <button
            type="button"
            className={cn(seg, "bg-perf-won")}
            style={{ width: `${(won / total) * 100}%` }}
            onClick={() => onPick("won")}
          >
            {format(won, "won")}
          </button>
        ) : null}
        {lost ? (
          <button
            type="button"
            className={cn(seg, "justify-end bg-perf-lost")}
            style={{ width: `${(lost / total) * 100}%` }}
            onClick={() => onPick("lost")}
          >
            {format(lost, "lost")}
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** Won vs lost in the period, by count and by value. Selecting a side filters the closed list. */
export function WonLostCard({
  buckets,
  periodLabel,
  onPick,
}: {
  buckets: Bucket[];
  periodLabel: string;
  onPick: (o: ClosedOutcome) => void;
}) {
  const won = buckets.find((b) => b.key === "won");
  const lost = buckets.find((b) => b.key === "lost");
  const any = (won?.count ?? 0) + (lost?.count ?? 0) > 0;
  return (
    <Panel
      aria-label="Won vs lost"
      title="Won vs lost"
      subtitle={`Closed opportunities in ${periodLabel}, by count and by value`}
    >
      {!any ? (
        <EmptyState>No closed opportunities in this period.</EmptyState>
      ) : (
        <div className="flex flex-col gap-4">
          <SplitBar
            label="By count"
            won={won?.count ?? 0}
            lost={lost?.count ?? 0}
            format={(v, side) => `${v} ${side}`}
            onPick={onPick}
          />
          <SplitBar
            label="By value"
            won={won?.value ?? 0}
            lost={lost?.value ?? 0}
            format={(v) => formatMoney(v)}
            onPick={onPick}
          />
          <Legend
            items={[
              ["Won", "bg-perf-won"],
              ["Lost", "bg-perf-lost"],
            ]}
          />
        </div>
      )}
    </Panel>
  );
}

/** Closed Lost value by loss reason. Selecting a reason filters the closed list. */
export function LossReasonsCard({
  reasons,
  periodLabel,
  selected,
  onPick,
}: {
  reasons: Bucket[];
  periodLabel: string;
  selected: string | undefined;
  onPick: (key: string) => void;
}) {
  const total = reasons.reduce((s, b) => s + b.value, 0) || 1;
  const max = Math.max(...reasons.map((b) => b.value), 0.01);
  return (
    <Panel
      aria-label="Why we lost"
      title="Why we lost"
      subtitle={`Closed lost value by loss reason · ${periodLabel}`}
    >
      {!reasons.length ? (
        <EmptyState>No lost opportunities in this period.</EmptyState>
      ) : (
        <div className="flex flex-col gap-1.5">
          {reasons.map((b) => (
            <button
              key={b.key || "none"}
              type="button"
              disabled={!b.key}
              aria-pressed={selected === b.key}
              onClick={() => onPick(b.key)}
              className={cn(
                "grid grid-cols-[minmax(0,170px)_minmax(0,1fr)_72px] items-center gap-3 rounded-lg border px-2.5 py-2 text-left",
                selected === b.key
                  ? "border-brand bg-table-row-hover"
                  : "border-transparent enabled:hover:bg-table-row-alt",
              )}
            >
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-[13px] font-semibold text-ink">
                  {b.label}
                </span>
                <span className="truncate text-xs text-ink-muted">
                  {b.count} {b.count === 1 ? "deal" : "deals"} ·{" "}
                  {Math.round((b.value / total) * 100)}% of lost value
                </span>
              </span>
              <span className="h-3 overflow-hidden rounded bg-bar-track">
                <span
                  className="block h-full bg-perf-lost"
                  style={{ width: `${(b.value / max) * 100}%` }}
                />
              </span>
              <span className="text-right font-semibold text-ink tabular-nums">
                {formatMoney(b.value)}
              </span>
            </button>
          ))}
        </div>
      )}
    </Panel>
  );
}
