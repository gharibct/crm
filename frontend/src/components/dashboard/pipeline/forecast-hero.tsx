import { Money } from "@/components/shared/money";
import type { ForecastSummary } from "@/lib/api/analytics";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { CATEGORY_CODE, CATEGORY_HINT, CodePill, Def, Swatch, WON_HINT } from "./ui";

/** "Q3" for a quarter ("Q3 FY 2026-27"), the whole FY label for the year. */
export const periodName = (h: ForecastSummary) => (h.span === "year" ? h.label : h.label.split(" ")[0]);

const SEAM = "shadow-[inset_-2px_0_0_var(--color-surface)]";

/** Sentence under the headline: how far from target, and whether best case closes the gap. */
function soWhat(h: ForecastSummary, headline: number) {
  const unit = h.span === "year" ? "year" : "quarter";
  if (h.target == null) return <>No target is set for these filters, so attainment is N/A.</>;
  const gap = headline - h.target;
  if (h.is_past)
    return (
      <>
        Closed at <b>{formatMoney(h.won)}</b>, <b>{formatMoney(Math.abs(gap))}</b> {gap >= 0 ? "over" : "under"} target.
      </>
    );
  if (gap >= 0)
    return (
      <>
        Won + commit is <b>{formatMoney(gap)} ahead</b> of target.
      </>
    );
  return (
    <>
      <b>{formatMoney(-gap)} short</b> of target.{" "}
      {h.best_case
        ? `Best case adds ${formatMoney(h.best_case)}${h.best_case >= -gap ? ", enough to close the gap" : `, still ${formatMoney(-gap - h.best_case)} short`}.`
        : `No best-case deals close this ${unit}.`}
    </>
  );
}

/** Zone 1, tinted card: the forecast (Closed Won + Commit; a closed period shows bookings) for the selected quarter,
 *  else the whole financial year, against its target, with the won / commit / best case / pipeline bar. A static summary: nothing here is clickable. */
export function ForecastHero({ hero, className }: { hero: ForecastSummary; className?: string }) {
  const q = periodName(hero);
  const unit = hero.span === "year" ? "year" : "quarter";
  const headline = hero.is_past ? hero.won : hero.forecast;
  const total = hero.won + hero.commit + hero.best_case + hero.pipeline;
  const max = hero.target != null ? Math.max(hero.target, total) * 1.08 || 1 : total || 1;
  const w = (v: number) => `${((v / max) * 100).toFixed(2)}%`;
  const segs: [number, string, string][] = [
    [hero.won, "bg-forecast-won", "Closed won · L0"],
    [hero.commit, "bg-forecast-commit", "Commit · L1"],
    [hero.best_case, "bg-forecast-best", "Best case · L2"],
    [hero.pipeline, "bg-forecast-pipeline", "Pipeline · L3"],
  ];
  const shown = segs.filter(([v]) => v > 0);
  const legend: [string, keyof typeof CATEGORY_CODE, number, string][] = [
    ["bg-forecast-won", "Closed won", hero.won, WON_HINT],
    ["bg-forecast-commit", "Commit", hero.commit, CATEGORY_HINT.Commit],
    ["bg-forecast-best", "Best case", hero.best_case, CATEGORY_HINT["Best case"]],
    ["bg-forecast-pipeline", "Pipeline", hero.pipeline, CATEGORY_HINT.Pipeline],
  ];

  return (
    <section
      aria-labelledby="fc-h"
      className={cn(
        "flex min-w-0 flex-col rounded-card border border-glass-line bg-tint p-5 shadow-card sm:p-6",
        className,
      )}
    >
      <div className="mb-1.5">
        <h2 id="fc-h" className="text-md font-semibold text-ink">
          {q}{" "}
          <Def tip={`Closed won in the ${unit} + Commit (L1 deals with an expected close in the ${unit}).`}>forecast</Def>
        </h2>
        <p className="mt-1 text-xs text-ink-muted">
          {hero.is_past ? "Bookings compared with target" : "Closed won + commit, compared with target"}
        </p>
      </div>
      <div className="text-display font-normal tracking-[-.03em] text-ink">
        <Money amount={headline} />
      </div>
      <div className="mt-1.5 text-sm text-ink-muted [&_b]:font-semibold [&_b]:text-ink">
        {hero.is_past ? "booked" : "won + commit"}
        {hero.target != null ? (
          <>
            {" "}of <b>{formatMoney(hero.target)}</b> target
          </>
        ) : null}
      </div>
      <p className="mt-3 text-xs text-ink-muted [&_b]:font-medium [&_b]:text-ink-body">{soWhat(hero, headline)}</p>

      <div
        role="img"
        aria-label={`${segs.map(([v, , n]) => `${n} ${formatMoney(v)}`).join(", ")}${hero.target != null ? `, target ${formatMoney(hero.target)}` : ""}`}
        className="relative mt-auto pt-[34px]"
      >
        <div className="flex h-11 overflow-hidden rounded-tile bg-hatch-soft">
          {shown.map(([v, cls, name], i) => (
            <i
              key={name}
              title={`${name}: ${formatMoney(v)}`}
              className={cn("block h-full transition-[width] duration-500", cls, i < shown.length - 1 && SEAM)}
              style={{ width: w(v) }}
            />
          ))}
        </div>
        {hero.target != null ? (
          <div aria-hidden className="absolute top-7 -bottom-1.5 w-0 border-l-2 border-brand" style={{ left: w(hero.target) }}>
            <span className="absolute -top-[19px] left-1/2 -translate-x-1/2 text-xs font-medium whitespace-nowrap text-brand">
              Target
            </span>
          </div>
        ) : null}
      </div>

      <div className="mt-[18px] grid grid-cols-2 gap-x-4 gap-y-3.5">
        {legend.map(([cls, label, v, tip]) => (
          <div key={label} className="grid grid-cols-[10px_1fr] items-center gap-x-2 gap-y-0.5 text-xs text-ink-muted">
            <Swatch className={cls} />
            <span className="flex items-center gap-1.5 leading-[18px]">
              <Def tip={tip}>{label}</Def>
              <CodePill code={CATEGORY_CODE[label]} />
            </span>
            <b className="col-start-2 text-lg font-medium text-ink tabular-nums">{formatMoney(v)}</b>
          </div>
        ))}
      </div>
    </section>
  );
}
