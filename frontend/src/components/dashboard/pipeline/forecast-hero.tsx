import type { ForecastSummary } from "@/lib/api/analytics";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { Swatch, attainmentTone } from "../shared/parts";

function Stat({
  label,
  swatch,
  value,
  className,
}: {
  label: string;
  swatch?: string;
  value: string;
  className?: string;
}) {
  return (
    <div>
      <div className="flex items-center gap-1.5 text-xs text-ink-muted">
        {swatch ? <Swatch className={swatch} /> : null}
        {label}
      </div>
      <div className={cn("text-lg font-bold text-ink tabular-nums", className)}>
        {value}
      </div>
    </div>
  );
}

/** The headline quarter: forecast (Closed Won + Commit) against the quarter target (rolled up like Sales Performance), with the
 *  won / commit / best-case bar, gap and coverage, plus the spec's weighted Quarterly Forecast. */
export function ForecastHero({
  hero,
  scopeLabel,
}: {
  hero: ForecastSummary;
  scopeLabel?: string;
}) {
  const target = hero.target;
  const ratio = target ? hero.forecast / target : null;
  const scale =
    Math.max(target ?? 0, hero.won + hero.commit + hero.best_case, 0.01) * 1.08;
  const pctOf = (v: number) => `${((v / scale) * 100).toFixed(1)}%`;
  const badge =
    ratio === null
      ? "bg-slate-100 text-slate-700"
      : ratio >= 1
        ? "bg-success-soft text-success"
        : ratio >= 0.9
          ? "bg-warning-soft text-warning"
          : "bg-danger-soft text-danger";
  const title = [
    hero.label,
    "forecast",
    hero.is_current ? "current quarter" : "selected quarter",
    scopeLabel,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <section
      aria-label="Quarter forecast"
      className="flex min-w-0 flex-col gap-4 rounded-xl border border-line bg-surface px-6 py-5 xl:col-span-2"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-semibold tracking-[.06em] text-ink-muted uppercase">
            {title}
          </div>
          <div className="mt-1 flex flex-wrap items-baseline gap-2.5">
            <span className="text-[34px] leading-none font-bold text-ink tabular-nums">
              {formatMoney(hero.forecast)}
            </span>
            <span className="text-ink-muted">
              forecast (won + commit) vs{" "}
              {target !== null ? (
                <>
                  <b className="text-ink tabular-nums">{formatMoney(target)}</b>{" "}
                  target
                </>
              ) : (
                "no target set"
              )}
            </span>
          </div>
        </div>
        <div
          className={cn(
            "rounded-full px-3 py-1.5 text-[13px] font-bold",
            badge,
          )}
        >
          {ratio === null
            ? "No target set"
            : `${Math.round(ratio * 100)}% of target`}
        </div>
      </div>

      <div>
        <div className="relative flex h-7 rounded-md bg-bar-track">
          <div
            title="Closed won"
            className="rounded-l-md bg-forecast-won"
            style={{ width: pctOf(hero.won) }}
          />
          <div
            title="Commit"
            className="bg-forecast-commit"
            style={{ width: pctOf(hero.commit) }}
          />
          <div
            title="Best case"
            className="bg-forecast-best"
            style={{ width: pctOf(hero.best_case) }}
          />
          {target !== null ? (
            <div
              aria-hidden
              className="absolute -top-1.5 -bottom-1.5 w-0.5 bg-ink"
              style={{ left: pctOf(target) }}
            />
          ) : null}
        </div>
        <div className="relative h-[18px] text-[11px] font-semibold text-ink">
          {target !== null ? (
            <span
              className="absolute top-1.5 -translate-x-1/2 whitespace-nowrap"
              style={{ left: pctOf(target) }}
            >
              Target
            </span>
          ) : null}
        </div>
      </div>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(130px,1fr))] gap-3">
        <Stat
          label="Closed won"
          swatch="bg-forecast-won"
          value={formatMoney(hero.won)}
        />
        <Stat
          label="Commit"
          swatch="bg-forecast-commit"
          value={formatMoney(hero.commit)}
        />
        <Stat
          label="Best case"
          swatch="bg-forecast-best"
          value={formatMoney(hero.best_case)}
        />
        <Stat label="Weighted forecast" value={formatMoney(hero.weighted)} />
        <Stat
          label="Gap to target"
          value={
            hero.gap === null
              ? "N/A"
              : hero.gap > 0
                ? `${formatMoney(hero.gap)} short`
                : `${formatMoney(-hero.gap)} ahead`
          }
          className={
            hero.gap === null
              ? "text-ink-muted"
              : hero.gap > 0
                ? "text-danger"
                : "text-success"
          }
        />
        <Stat
          label="Pipeline coverage"
          value={
            hero.coverage === null ? "N/A" : `${hero.coverage.toFixed(1)}×`
          }
          className={attainmentTone(
            hero.coverage === null ? null : hero.coverage / 2,
            0.6,
          )}
        />
      </div>
    </section>
  );
}
