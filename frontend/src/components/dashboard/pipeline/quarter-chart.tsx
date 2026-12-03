import type { Bucket, QuarterForecast } from "@/lib/api/analytics";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { CATEGORY_CODE, Card, CodePill, Swatch, plural } from "./ui";

/** Zone 1: closed won plus open pipeline by forecast category per quarter, against each quarter's target.
 *  Selecting a quarter opens its deals in the drill-down panel. */
export function QuarterChart({
  quarters,
  selected,
  onPick,
  noCloseDate,
  outsideFy,
  fyLabel,
  className,
}: {
  quarters: QuarterForecast[];
  selected: number | null;
  onPick: (q: number) => void;
  noCloseDate: Bucket;
  outsideFy: Bucket | null;
  fyLabel: string;
  className?: string;
}) {
  const totals = quarters.map((x) => x.won + x.commit + x.best_case + x.pipeline);
  const max = Math.max(1, ...quarters.map((x, i) => Math.max(totals[i], x.target ?? 0))) * 1.12;
  const h = (v: number) => `${((v / max) * 100).toFixed(2)}%`;
  const notes: string[] = [];
  if (noCloseDate.count)
    notes.push(
      `${plural(noCloseDate.count, "open opportunity", "open opportunities")} (${formatMoney(noCloseDate.value)}) ${noCloseDate.count === 1 ? "has" : "have"} no revenue rows (not scheduled)`,
    );
  if (outsideFy?.count) notes.push(`${outsideFy.count} (${formatMoney(outsideFy.value)}) with revenue outside ${fyLabel}`);
  const outside = noCloseDate.count + (outsideFy?.count ?? 0);

  return (
    <Card
      aria-labelledby="q-h"
      className={className}
      title={<span id="q-h">Bookings vs target by quarter</span>}
      subtitle="Closed won plus open revenue by forecast category · select a quarter to see its deals"
    >
      <div className="mb-3 flex flex-wrap gap-3.5 text-xs text-ink-body">
        {(
          [
            ["bg-forecast-won", "Closed won"],
            ["bg-forecast-commit", "Commit"],
            ["bg-forecast-best", "Best case"],
            ["bg-forecast-pipeline", "Pipeline"],
          ] as const
        ).map(([cls, n]) => (
          <span key={n} className="inline-flex items-center gap-1.5">
            <Swatch className={cls} />
            {n}
            <CodePill code={CATEGORY_CODE[n]} />
          </span>
        ))}
        <span className="inline-flex items-center gap-1.5">
          <i aria-hidden className="inline-block w-3.5 border-t-2 border-dashed border-brand" />
          Target
        </span>
      </div>

      {/* Plot / baseline / labels are three shared rows (subgrid): a quarter whose labels wrap to more lines
          keeps the same plot height, so all four baselines stay on one line (UX 2026-11-23). */}
      <div className="grid flex-1 grid-cols-4 grid-rows-[1fr_auto_auto] gap-x-2 pt-2">
        {quarters.map((x, i) => {
          const n = i + 1;
          const on = selected === n;
          const att = x.target ? Math.round(((x.is_past ? x.won : x.won + x.commit) / x.target) * 100) : null;
          const attTxt =
            att == null ? "No target" : x.is_past ? `${att}% attained` : x.won + x.commit ? `${att}% forecast` : "Not started";
          const segs: [number, string, string][] = [
            [x.won, "bg-forecast-won", "Closed won"],
            [x.commit, "bg-forecast-commit", "Commit"],
            [x.best_case, "bg-forecast-best", "Best case"],
            [x.pipeline, "bg-forecast-pipeline", "Pipeline"],
          ];
          const shown = segs.filter(([v]) => v > 0);
          return (
            <button
              key={x.key}
              type="button"
              aria-pressed={on}
              onClick={() => onPick(n)}
              title={[...segs.map(([v, , name]) => `${name}: ${formatMoney(v)}`), `Target: ${formatMoney(x.target)}`].join("\n")}
              className={cn(
                "row-span-3 grid grid-rows-subgrid rounded-card px-1 pt-1.5 pb-2 transition-colors",
                on ? "bg-info-soft" : "hover:bg-brand-wash",
              )}
            >
              <div className="relative mt-[22px] min-h-[170px]">
                <div
                  className="absolute inset-x-0 mb-1.5 text-center text-xs font-semibold text-ink tabular-nums"
                  style={{ bottom: `calc(${h(Math.max(totals[i], x.target ?? 0))} + 6px)` }}
                >
                  {formatMoney(totals[i])}
                </div>
                <div className="absolute bottom-0 left-1/2 -ml-[22px] flex h-full w-11 flex-col-reverse gap-0.5">
                  {shown.map(([v, cls, name], j) => (
                    <i
                      key={name}
                      className={cn("block w-full transition-[height] duration-500", cls, j === shown.length - 1 && "rounded-t-control")}
                      style={{ height: h(v) }}
                    />
                  ))}
                </div>
                {x.target ? (
                  <div
                    aria-hidden
                    className="absolute inset-x-[6%] h-0 border-t-2 border-dashed border-brand"
                    style={{ bottom: h(x.target) }}
                  />
                ) : null}
              </div>
              <div className="-mx-1 h-px self-end bg-table-header-border" />
              <div className="mt-2 text-center">
                <b className="block text-sm font-semibold text-ink">
                  Q{n}
                  {x.is_current ? " · now" : ""}
                </b>
                <small className="mt-px block text-xs text-ink-muted">
                  Target {x.target ? formatMoney(x.target) : "N/A"}
                </small>
                <div
                  className={cn(
                    "mt-1 text-xs font-medium",
                    on ? "text-ink" : att != null && x.is_past && att >= 100 ? "text-success-strong" : "text-ink-muted",
                  )}
                >
                  {attTxt}
                </div>
              </div>
            </button>
          );
        })}
      </div>
      {notes.length ? (
        <p className="mt-3 text-xs text-ink-muted">
          {notes.join(" · ")}, so {outside === 1 ? "it is" : "they are"} not in any quarter above.
        </p>
      ) : null}
    </Card>
  );
}
