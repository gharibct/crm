import type { PerformanceDashboard } from "@/lib/api/analytics";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { Def, Mini, signed } from "@/components/shared/glass-kit";
import { RING_CARD, RingGauge } from "../shared/ring-gauge";
import { periodStats } from "./attainment-hero";

/** Zone 1, sky card: attainment % with the expected-by-today point on the ring, plus four minis. */
export function PerfProgressCard({ d, className }: { d: PerformanceDashboard; className?: string }) {
  const P = periodStats(d);
  const ratio = P.target ? P.booked / P.target : null;
  const live = !P.done && !P.notStarted;
  const ahead = P.expected != null && P.booked >= P.expected;
  const pace =
    ratio == null
      ? "No target for these filters"
      : ratio >= 1
        ? "Target met"
        : P.notStarted
          ? "Not started"
          : P.done
            ? "Period closed"
            : ahead
              ? "On pace"
              : "Behind pace";
  const tone = (v: number | null) => (v == null ? undefined : v < 0 ? "neg" : "pos");

  return (
    <section aria-labelledby="prg-h" className={cn(RING_CARD, className)}>
      <div className="mb-4">
        <h2 id="prg-h" className="text-md font-semibold text-ink">
          {d.period_label} progress
        </h2>
        <p className="mt-1 text-xs text-ink-muted">Booked as a share of target</p>
      </div>
      <RingGauge
        ratio={ratio}
        caption={pace}
        expected={P.target && P.expected != null && live ? P.expected / P.target : null}
        expectedTip={P.expected != null ? `Expected by today: ${formatMoney(P.expected)}` : undefined}
        label={ratio == null ? "No target" : `${Math.round(ratio * 100)}% of target, ${pace.toLowerCase()}`}
      />
      <div className="mt-auto grid grid-cols-2 gap-x-3 gap-y-3.5 pt-[18px]">
        <Mini k="Variance to target" v={signed(P.variance, formatMoney)} tone={tone(P.variance)} />
        <Mini
          k={<Def tip="Booked minus expected by today. The dot on the ring marks expected by today.">Vs expected today</Def>}
          v={live ? signed(P.vsExpected, formatMoney) : "—"}
          tone={live ? tone(P.vsExpected) : undefined}
        />
        <Mini k={`Needed in ${P.daysLeft} days`} v={P.needed == null ? "N/A" : formatMoney(P.needed)} />
        <Mini k="Period elapsed" v={`${Math.round(P.elapsed * 100)}%`} />
      </div>
    </section>
  );
}
