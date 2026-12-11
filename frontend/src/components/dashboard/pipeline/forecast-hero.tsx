import { Money } from "@/components/shared/money";
import type { ForecastSummary } from "@/lib/api/analytics";
import { formatMoney } from "@/lib/money";
import { LEVEL_HINT, l0Of } from "@/lib/funnel-levels";
import { cn } from "@/lib/utils";
import { Def, Swatch } from "./ui";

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
        L0 + L0-X + L1 is <b>{formatMoney(gap)} ahead</b> of target.
      </>
    );
  return (
    <>
      <b>{formatMoney(-gap)} short</b> of target.{" "}
      {h.best_case
        ? `L2 adds ${formatMoney(h.best_case)}${h.best_case >= -gap ? ", enough to close the gap" : `, still ${formatMoney(-gap - h.best_case)} short`}.`
        : `No L2 deals close this ${unit}.`}
    </>
  );
}

/** Zone 1, tinted card: the forecast (L0 + L0-X + L1; a closed period shows bookings) for the selected quarter,
 *  else the whole financial year, against its target, with the L0 / L0-X / L1 / L2 / L3 bar. A static summary:
 *  nothing here is clickable. */
export function ForecastHero({ hero, l0xHint, className }: { hero: ForecastSummary; l0xHint: string; className?: string }) {
  const q = periodName(hero);
  const unit = hero.span === "year" ? "year" : "quarter";
  const headline = hero.is_past ? hero.won : hero.forecast;
  const total = hero.won + hero.commit + hero.best_case + hero.pipeline;
  const max = hero.target != null ? Math.max(hero.target, total) * 1.08 || 1 : total || 1;
  const w = (v: number) => `${((v / max) * 100).toFixed(2)}%`;
  // [amount, swatch, code, hint]: the bar segments and the legend below it.
  const levels: [number, string, string, string][] = [
    [l0Of(hero.won, hero.won_l0x), "bg-forecast-won", "L0", LEVEL_HINT.L0],
    [hero.won_l0x, "bg-forecast-won-x", "L0-X", l0xHint],
    [hero.commit, "bg-forecast-commit", "L1", LEVEL_HINT.L1],
    [hero.best_case, "bg-forecast-best", "L2", LEVEL_HINT.L2],
    [hero.pipeline, "bg-forecast-pipeline", "L3", LEVEL_HINT.L3],
  ];
  const segs = levels.map(([v, cls, code]) => [v, cls, code] as const);
  const shown = segs.filter(([v]) => v > 0);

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
          <Def tip={`L0 + L0-X booked in the ${unit} + L1 (open deals at negotiation or contract) counting in the ${unit}.`}>forecast</Def>
        </h2>
        <p className="mt-1 text-xs text-ink-muted">
          {hero.is_past ? "Bookings compared with target" : "L0 + L0-X + L1, compared with target"}
        </p>
      </div>
      <div className="text-display font-normal tracking-[-.03em] text-ink">
        <Money amount={headline} />
      </div>
      <div className="mt-1.5 text-sm text-ink-muted [&_b]:font-semibold [&_b]:text-ink">
        {hero.is_past ? "booked" : "L0 + L0-X + L1"}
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
        {levels.map(([v, cls, code, tip]) => (
          <div key={code} className="grid grid-cols-[10px_1fr] items-center gap-x-2 gap-y-0.5 text-xs text-ink-muted">
            <Swatch className={cls} />
            <span className="flex items-center gap-1.5 leading-[18px]">
              <Def tip={tip}>{code}</Def>
            </span>
            <b className="col-start-2 text-lg font-medium text-ink tabular-nums">{formatMoney(v)}</b>
          </div>
        ))}
      </div>
    </section>
  );
}
