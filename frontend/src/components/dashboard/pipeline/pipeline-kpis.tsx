import type { Kpi } from "@/lib/api/analytics";
import { formatMoney } from "@/lib/money";
import { KpiCard, opportunities } from "../shared/parts";

/** The four tiles beside the forecast. Together with the hero they carry every spec KPI
 *  (open count, pipeline, weighted, quarterly forecast, over 90 days). */
export function PipelineKpis({
  kpis,
  onShowAll,
  onSortByValue,
  onShowOver90,
}: {
  kpis: Kpi[];
  onShowAll: () => void;
  onSortByValue: () => void;
  onShowOver90: () => void;
}) {
  const k = Object.fromEntries(kpis.map((x) => [x.key, x.value])) as Record<
    string,
    number | null
  >;
  const gross = k.pipeline ?? 0;
  const over90 = k.over90 ?? 0;
  return (
    <div className="grid min-w-0 grid-cols-2 gap-4">
      <KpiCard
        label="Open pipeline"
        value={formatMoney(gross)}
        sub={opportunities(k.open ?? 0, "open")}
        onClick={onShowAll}
      />
      <KpiCard
        label="Weighted"
        value={formatMoney(k.weighted)}
        sub={`${gross ? Math.round(((k.weighted ?? 0) / gross) * 100) : 0}% of gross, probability-adjusted`}
        onClick={onShowAll}
      />
      <KpiCard
        label="Avg deal size"
        value={formatMoney(k.avg_deal)}
        sub={`Largest ${formatMoney(k.largest)}`}
        onClick={onSortByValue}
      />
      <KpiCard
        label="Over 90 days in stage"
        value={String(over90)}
        sub={`${k.past_due ?? 0} past expected close · show in list`}
        onClick={onShowOver90}
        alert={over90 > 0}
      />
    </div>
  );
}
