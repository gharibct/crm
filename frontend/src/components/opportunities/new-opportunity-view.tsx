"use client";

import { WithDraft, type DraftRef } from "@/components/agents/draft-prefill";
import { EmptyState } from "@/components/forms/empty-state";
import { LoadingState, PageShell, ScreenState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { useConfig } from "@/lib/api/config";
import { useSalesStructure } from "@/lib/api/sales-structure";
import { useCan } from "@/stores/session";
import type { OpportunityPreset } from "./opportunity-form-model";
import { OpportunityPageForm } from "./opportunity-page-form";

/** /opportunities/new: the full-page form in create mode (decision 2026-11-03, redesign). */
export function NewOpportunityView({ preset, draft }: { preset?: OpportunityPreset; draft?: DraftRef }) {
  const config = useConfig();
  const structure = useSalesStructure();
  const canCreate = useCan("opportunity.create");

  if (config.isLoading || structure.isLoading) return <ScreenState><LoadingState /></ScreenState>;
  if (config.isError || structure.isError || !config.data || !structure.data) {
    const failed = config.isError ? config : structure;
    return <ScreenState><QueryErrorState error={failed.error} onRetry={() => failed.refetch()} /></ScreenState>;
  }
  if (!canCreate) {
    return (
      <PageShell crumbs={[{ label: "Opportunities", href: "/opportunities" }, { label: "New" }]} title="New opportunity">
        <EmptyState>Only sales roles (Salesperson, Sales Manager, Sales Head, Administrator) create Opportunities.</EmptyState>
      </PageShell>
    );
  }
  const [cfg, sales] = [config.data, structure.data];
  return <WithDraft source={draft}>{(prefill) => <OpportunityPageForm cfg={cfg} structure={sales} preset={preset} prefill={prefill} />}</WithDraft>;
}
