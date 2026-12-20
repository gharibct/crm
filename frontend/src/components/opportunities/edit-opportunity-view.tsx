"use client";

import Link from "next/link";

import { useReviewPrefill, type ReviewRef } from "@/components/agents/review-apply";
import { EmptyState } from "@/components/forms/empty-state";
import { LoadingState, PageShell, ScreenState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { useConfig } from "@/lib/api/config";
import { useLineItems, useOpportunity } from "@/lib/api/opportunities";
import { useSalesStructure } from "@/lib/api/sales-structure";
import { opportunityActionReasons } from "./opportunity-actions";
import { OpportunityPageForm } from "./opportunity-page-form";

/** /opportunities/[id]/edit: the full-page form in edit mode. Records that can't be edited
 *  (closed, discontinued, view-only) show why instead of the form; the API enforces it. */
export function EditOpportunityView({ id, source }: { id: string; source?: ReviewRef }) {
  const prefill = useReviewPrefill(source);
  const si = useOpportunity(id);
  const lines = useLineItems(id);
  const config = useConfig();
  const structure = useSalesStructure();

  if (si.isLoading || lines.isLoading || config.isLoading || structure.isLoading) return <ScreenState><LoadingState /></ScreenState>;
  const failed = si.isError ? si : lines.isError ? lines : config.isError ? config : structure.isError ? structure : null;
  if (failed || !si.data || !lines.data || !config.data || !structure.data) {
    return <ScreenState><QueryErrorState error={failed?.error ?? null} onRetry={() => (failed ?? si).refetch()} /></ScreenState>;
  }
  const reason = opportunityActionReasons(si.data).edit;
  if (reason) {
    return (
      <PageShell
        crumbs={[{ label: "Opportunities", href: "/opportunities" }, { label: si.data.code, href: `/opportunities/${si.data.id}` }, { label: "Edit" }]}
        title={`Edit ${si.data.name}`}
      >
        <EmptyState>{reason}</EmptyState>
        <div className="mt-4">
          <Button asChild variant="outline">
            <Link href={`/opportunities/${si.data.id}`}>Back to the opportunity</Link>
          </Button>
        </div>
      </PageShell>
    );
  }
  // Keyed by the saved version, so a save (or someone else's) restarts the comparison.
  return <OpportunityPageForm key={si.data.updated_at} cfg={config.data} structure={structure.data} si={si.data} prefill={prefill} savedLines={lines.data.filter((l) => l.status !== "Dropped")} />;
}
