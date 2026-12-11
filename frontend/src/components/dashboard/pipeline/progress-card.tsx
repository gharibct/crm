import type { ForecastSummary } from "@/lib/api/analytics";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { Def, Mini } from "@/components/shared/glass-kit";
import { RING_CARD, RingGauge } from "../shared/ring-gauge";
import { periodName } from "./forecast-hero";

/** Zone 1, sky card: the forecast (selected quarter, else the year) as a share of target, and four minis. */
export function ProgressCard({ hero, className }: { hero: ForecastSummary; className?: string }) {
  const q = periodName(hero);
  const unit = hero.span === "year" ? "year" : "quarter";
  const headline = hero.is_past ? hero.won : hero.forecast;
  const ratio = hero.target ? headline / hero.target : null;
  const gap = hero.target != null ? headline - hero.target : null;
  const coverage = hero.is_past
    ? "—"
    : hero.coverage != null
      ? `${hero.coverage.toFixed(1)}×`
      : hero.target == null
        ? "N/A"
        : "Met";

  return (
    <section aria-labelledby="rg-h" className={cn(RING_CARD, className)}>
      <div className="mb-4">
        <h2 id="rg-h" className="text-md font-semibold text-ink">
          {q} progress
        </h2>
        <p className="mt-1 text-xs text-ink-muted">{hero.is_past ? "Booked" : "L0 + L0-X + L1"} as a share of target</p>
      </div>
      <RingGauge
        ratio={ratio}
        caption={ratio == null ? "No target for these filters" : "of target"}
        label={ratio == null ? "No target for these filters" : `${Math.round(ratio * 100)}% of target`}
      />
      <div className="mt-auto grid grid-cols-[max-content_max-content] justify-between gap-x-3 gap-y-3.5 pt-[18px]">
        <Mini
          k={<Def tip={`Σ value × probability for open revenue dated in this ${unit}.`}>Weighted forecast</Def>}
          v={formatMoney(hero.weighted)}
        />
        <Mini
          k={gap != null && gap >= 0 ? "Ahead of target" : "Gap to target"}
          v={gap == null ? "N/A" : formatMoney(Math.abs(gap))}
          tone={gap == null ? undefined : gap < 0 ? "neg" : "pos"}
        />
        <Mini k={`Open deals in ${unit}`} v={hero.count} />
        <Mini
          k={
            <Def tip={`Open pipeline closing this ${unit} ÷ target still to win. Below 1× means even winning every open deal would not reach target.`}>
              Coverage
            </Def>
          }
          v={coverage}
        />
      </div>
    </section>
  );
}
