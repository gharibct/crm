"use client";

import { Money } from "@/components/shared/money";
import type { PerformanceDashboard } from "@/lib/api/analytics";
import { formatMoney } from "@/lib/money";
import { DashboardHeader, HeaderKpi } from "@/components/shared/page-header";
import { Def } from "@/components/shared/glass-kit";

/** Header with the win / loss KPIs. Won and Lost are subsets of the closed deals, so they open the panel. */
export function PerformanceHeader({
  measure,
  d,
  meta,
  updatedAt,
  selected,
  onResult,
}: {
  /** "Sales" or "Revenue": the analysis group this page belongs to. */
  measure: string;
  d: PerformanceDashboard | undefined;
  meta: string;
  updatedAt: number;
  selected: string | null;
  onResult: (r: "won" | "lost") => void;
}) {
  const k = Object.fromEntries((d?.kpis ?? []).map((x) => [x.key, x.value])) as Record<string, number | null>;
  const lost = k.lost ?? 0;
  return (
    <DashboardHeader eyebrow={`${measure} analysis · ${measure} performance`} title={`${measure} performance`} meta={meta} updatedAt={updatedAt} kpisLabel="Win and loss KPIs">
      {d ? (
        <>
          <HeaderKpi
            minWidth="sm:min-w-32"
            on={selected === "result:won"}
            onClick={() => onResult("won")}
            label="Won"
            value={k.won ?? 0}
            badge={formatMoney(k.booked)}
            sub="booked"
          />
          <HeaderKpi
            minWidth="sm:min-w-28"
            on={selected === "result:lost"}
            onClick={() => onResult("lost")}
            label="Lost"
            value={lost}
            badge={formatMoney(k.lost_value)}
            hotBadge={lost > 0}
            sub="lost value"
          />
          <HeaderKpi
            minWidth="sm:min-w-40"
            label={<Def tip="Won ÷ (won + lost). N/A when nothing closed in the period.">Win rate</Def>}
            value={k.win_rate == null ? "N/A" : `${Math.round(k.win_rate)}%`}
            badge={k.win_rate_value == null ? undefined : `${Math.round(k.win_rate_value)}% by value`}
            sub="won ÷ closed"
          />
          <HeaderKpi
            minWidth="sm:min-w-32"
            label="Avg deal size"
            value={<Money amount={k.avg_deal} />}
            sub={k.largest_win == null ? "—" : <>Largest win <b>{formatMoney(k.largest_win)}</b></>}
          />
        </>
      ) : null}
    </DashboardHeader>
  );
}
