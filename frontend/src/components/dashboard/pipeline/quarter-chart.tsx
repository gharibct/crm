import type { Bucket, QuarterForecast } from "@/lib/api/analytics";
import { formatMoney } from "@/lib/money";
import { LEVEL_HINT, l0Of } from "@/lib/funnel-levels";
import { cn } from "@/lib/utils";
import { Card, Def, Swatch, plural } from "./ui";

/** Zone 1: L0 / L0-X bookings plus open L1 / L2 / L3 per quarter, against each quarter's target.
 *  Selecting a quarter opens its deals in the drill-down panel. */
export function QuarterChart({
  quarters,
  selected,
  onPick,
  noCloseDate,
  outsideFy,
  fyLabel,
  l0xHint,
  className,
}: {
  quarters: QuarterForecast[];
  l0xHint: string;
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
      subtitle="L0 and L0-X bookings plus open L1 / L2 / L3 · select a quarter to see its deals"
    >
      <div className="mb-3 flex flex-wrap gap-3.5 text-xs text-ink-body">
        {(
          [
            ["bg-forecast-won", "L0", LEVEL_HINT.L0],
            ["bg-forecast-won-x", "L0-X", l0xHint],
            ["bg-forecast-commit", "L1", LEVEL_HINT.L1],
            ["bg-forecast-best", "L2", LEVEL_HINT.L2],
            ["bg-forecast-pipeline", "L3", LEVEL_HINT.L3],
          ] as const
        ).map(([cls, n, tip]) => (
          <span key={n} className="inline-flex items-center gap-1.5">
            <Swatch className={cls} />
            <Def tip={tip}>{n}</Def>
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
            [l0Of(x.won, x.won_l0x), "bg-forecast-won", "L0"],
            [x.won_l0x, "bg-forecast-won-x", "L0-X"],
            [x.commit, "bg-forecast-commit", "L1"],
            [x.best_case, "bg-forecast-best", "L2"],
            [x.pipeline, "bg-forecast-pipeline", "L3"],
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
