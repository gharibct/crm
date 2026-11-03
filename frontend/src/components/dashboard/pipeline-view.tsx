"use client";

import { OpportunityFilterBar } from "@/components/opportunities/opportunity-filter-bar";
import { LoadingState, PageShell } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { useOppFilter } from "@/hooks/use-opp-filter";
import { usePipeline } from "@/lib/api/analytics";
import { useConfig } from "@/lib/api/config";
import { BreakdownCard, PipelineKpis, StageAndQuarterCards, useDrill } from "./pipeline-panels";

export function PipelineView() {
  const config = useConfig();
  const { filter, setFilter, extras, setExtras } = useOppFilter({}, ["by"]);
  const by = extras.by || "owner";
  const pipeline = usePipeline(filter, by);
  const drill = useDrill(filter);
  const currency = config.data?.settings.base_currency ?? "INR";

  return (
    <PageShell
      crumbs={[{ label: "Home", href: "/dashboard" }, { label: "Sales Pipeline" }]}
      title="Sales Pipeline"
      subtitle="Bookings forecast: open deals by expected close date, won deals by actual closure date (not revenue recognition)."
    >
      <OpportunityFilterBar filter={filter} onChange={setFilter} />
      {pipeline.isError ? (
        <QueryErrorState error={pipeline.error} onRetry={() => pipeline.refetch()} />
      ) : pipeline.isPending ? (
        <LoadingState />
      ) : (
        <>
          <PipelineKpis data={pipeline.data} currency={currency} drill={drill} />
          <StageAndQuarterCards data={pipeline.data} currency={currency} drill={drill} />
          <BreakdownCard data={pipeline.data} currency={currency} by={by} onBy={(b) => setExtras({ by: b })} drill={drill} />
        </>
      )}
    </PageShell>
  );
}
