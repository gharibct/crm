"use client";

import { Money } from "@/components/shared/money";
import type { PipelineDashboard } from "@/lib/api/analytics";
import { formatMoney } from "@/lib/money";
import { DashboardHeader, HeaderKpi } from "@/components/shared/page-header";
import { Def, pct } from "@/components/shared/glass-kit";

/** Greeting header with the four open-pipeline KPIs (spec 11.8). Only "Open over 90 days" is a subset of
 *  the list, so only it opens the drill-down. */
export function PipelineHeader({
  eyebrow,
  d,
  meta,
  updatedAt,
  over90On,
  onOver90,
}: {
  eyebrow: string;
  d: PipelineDashboard | undefined;
  meta: string;
  updatedAt: number;
  over90On: boolean;
  onOver90: () => void;
}) {
  const k = Object.fromEntries((d?.kpis ?? []).map((x) => [x.key, x.value])) as Record<string, number | null>;
  const gross = k.pipeline ?? 0;
  const open = k.open ?? 0;
  const over90 = k.over90 ?? 0;

  return (
    <DashboardHeader eyebrow={eyebrow} greet meta={meta} updatedAt={updatedAt} kpisLabel="Open pipeline KPIs">
      {d ? (
        <>
          <HeaderKpi
            minWidth="sm:min-w-48"
            label="Open pipeline"
            value={<Money amount={gross} />}
            badge={`${open} deal${open === 1 ? "" : "s"}`}
            sub="Gross value of open opportunities"
          />
          <HeaderKpi
            minWidth="sm:min-w-44"
            label={
              <Def tip="Σ value × probability. Probability comes from the stage default unless the owner overrode it.">
                Weighted
              </Def>
            }
            value={<Money amount={k.weighted} />}
            badge={gross ? `${pct(k.weighted ?? 0, gross)}%` : undefined}
            sub="of gross"
          />
          <HeaderKpi
            minWidth="sm:min-w-32"
            label="Avg deal size"
            value={<Money amount={k.avg_deal} />}
            sub={k.largest == null ? "—" : <>Largest <b>{formatMoney(k.largest)}</b></>}
          />
          <HeaderKpi
            minWidth="sm:min-w-40"
            on={over90On}
            onClick={onOver90}
            label={<Def tip="Open opportunities created more than 90 days ago (decision 2026-11-04).">Open over 90 days</Def>}
            value={over90}
            alert={over90 > 0}
            sub={`${k.past_due ?? 0} past expected close`}
          />
        </>
      ) : null}
    </DashboardHeader>
  );
}
