import type * as React from "react";

import { Money } from "@/components/shared/money";
import type { PerformanceDashboard } from "@/lib/api/analytics";
import { formatMoney } from "@/lib/money";
import { LEVEL_HINT } from "@/lib/funnel-levels";
import { cn } from "@/lib/utils";
import { Def, Swatch } from "@/components/shared/glass-kit";

/** Period figures shared by the attainment and progress cards. */
export function periodStats(d: PerformanceDashboard) {
  const k = Object.fromEntries(d.kpis.map((x) => [x.key, x.value])) as Record<string, number | null>;
  const booked = k.booked ?? 0;
  const target = k.target ?? null;
  const expected = d.expected_to_date;
  const elapsed = d.elapsed_pct / 100;
  const notStarted = elapsed <= 0;
  const done = d.days_remaining === 0;
  return {
    booked,
    target,
    expected,
    elapsed,
    notStarted,
    done,
    daysLeft: d.days_remaining,
    variance: target != null ? booked - target : null,
    vsExpected: expected != null ? booked - expected : null,
    needed: target != null ? Math.max(target - booked, 0) : null,
  };
}

/** Zone 1, tinted card: L0 + L0-X bookings against target (bar split L0 / L0-X), with the expected-by-today
 *  marker. Static. */
export function AttainmentHero({ d, l0xHint, className }: { d: PerformanceDashboard; l0xHint: string; className?: string }) {
  const P = periodStats(d);
  const l0x = d.booked_l0x;
  const l0 = P.booked - l0x;
  const label = d.period_label;
  const max = P.target != null ? Math.max(P.target, P.booked) * 1.04 || 1 : P.booked || 1;
  const w = (v: number) => `${((v / max) * 100).toFixed(2)}%`;
  const showExp = P.expected != null && !P.done && !P.notStarted;

  let soWhat: React.ReactNode;
  if (P.target == null) soWhat = "No target is set for these filters, so attainment shows as N/A.";
  else if (P.notStarted) soWhat = `${label} has not started yet.`;
  else if ((P.variance ?? 0) >= 0)
    soWhat = (
      <>
        Target met: <b>{formatMoney(P.variance)} over</b>.
      </>
    );
  else if (P.done)
    soWhat = (
      <>
        Closed <b>{formatMoney(-(P.variance ?? 0))} under</b> target.
      </>
    );
  else
    soWhat = (
      <>
        <b>
          {formatMoney(Math.abs(P.vsExpected ?? 0))} {(P.vsExpected ?? 0) < 0 ? "behind" : "ahead of"}
        </b>{" "}
        today&apos;s pace; <b>{formatMoney(P.needed)}</b> still needed in {P.daysLeft} days.
      </>
    );

  return (
    <section
      aria-labelledby="at-h"
      className={cn("flex min-w-0 flex-col rounded-card border border-glass-line bg-tint p-5 shadow-card sm:p-6", className)}
    >
      <div className="mb-1.5">
        <h2 id="at-h" className="text-md font-semibold text-ink">
          {label} attainment
        </h2>
        <p className="mt-1 text-xs text-ink-muted">L0 + L0-X bookings, compared with target</p>
      </div>
      <div className="text-display font-normal tracking-[-.03em] text-ink">
        <Money amount={P.booked} />
      </div>
      <div className="mt-1.5 text-sm text-ink-muted [&_b]:font-semibold [&_b]:text-ink">
        booked
        {P.target != null ? (
          <>
            {" "}of <b>{formatMoney(P.target)}</b> target
          </>
        ) : null}
      </div>
      <p className="mt-3 text-xs text-ink-muted [&_b]:font-medium [&_b]:text-ink-body">{soWhat}</p>

      <div
        role="img"
        aria-label={`Booked ${formatMoney(P.booked)}${P.expected != null ? `, expected by today ${formatMoney(P.expected)}` : ""}${P.target != null ? `, target ${formatMoney(P.target)}` : ""}`}
        className="relative mt-auto pt-[34px]"
      >
        <div className="flex h-11 overflow-hidden rounded-tile bg-bar-track">
          {l0 ? (
            <i title={`L0: ${formatMoney(l0)}`} className="block h-full bg-forecast-won transition-[width] duration-500" style={{ width: w(l0) }} />
          ) : null}
          {l0x ? (
            <i title={`L0-X: ${formatMoney(l0x)}`} className="block h-full bg-forecast-won-x transition-[width] duration-500" style={{ width: w(l0x) }} />
          ) : null}
        </div>
        {showExp ? (
          <div aria-hidden className="absolute top-7 -bottom-1.5 w-0 border-l-2 border-dashed border-chart-step" style={{ left: w(P.expected ?? 0) }}>
            <span className="absolute -top-[19px] left-1/2 -translate-x-1/2 text-xs font-medium whitespace-nowrap text-ink-muted">
              Expected today
            </span>
          </div>
        ) : null}
        {P.target != null ? (
          <div aria-hidden className="absolute top-7 -bottom-1.5 w-0 border-l-2 border-brand" style={{ left: w(P.target) }}>
            <span className="absolute -top-[19px] left-1/2 -translate-x-1/2 text-xs font-medium whitespace-nowrap text-brand">Target</span>
          </div>
        ) : null}
      </div>

      <div className="mt-[18px] grid grid-cols-2 gap-x-4 gap-y-3.5">
        <Legend mark={<Swatch className="bg-forecast-won" />} label={<Def tip={LEVEL_HINT.L0}>L0</Def>} value={formatMoney(l0)} />
        <Legend mark={<Swatch className="bg-forecast-won-x" />} label={<Def tip={l0xHint}>L0-X</Def>} value={formatMoney(l0x)} />
        {P.expected != null ? (
          <Legend
            mark={<i aria-hidden className="h-3 w-0 justify-self-center border-l-2 border-dashed border-chart-step" />}
            label={<Def tip="Each quarter's target × the share of that quarter that has passed.">Expected by today</Def>}
            value={formatMoney(P.expected)}
          />
        ) : null}
        {P.target != null ? (
          <Legend
            mark={<i aria-hidden className="h-3 w-0.5 justify-self-center rounded-2xs bg-ink" />}
            label="Target"
            value={formatMoney(P.target)}
          />
        ) : null}
      </div>
    </section>
  );
}

function Legend({ mark, label, value }: { mark: React.ReactNode; label: React.ReactNode; value: string }) {
  return (
    <div className="grid grid-cols-[10px_1fr] items-center gap-x-2 gap-y-0.5 text-xs text-ink-muted">
      {mark}
      <span className="leading-[18px]">{label}</span>
      <b className="col-start-2 text-lg font-medium text-ink tabular-nums">{value}</b>
    </div>
  );
}
