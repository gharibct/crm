"use client";

import Link from "next/link";

import { EmptyState } from "@/components/forms/empty-state";
import { LoadingState, PageShell, ScreenState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { useConfig } from "@/lib/api/config";
import { useInitiative } from "@/lib/api/initiatives";
import { useSalesStructure } from "@/lib/api/sales-structure";
import { initiativeActionReasons } from "./initiative-actions";
import { InitiativePageForm } from "./initiative-page-form";

/** /initiatives/[id]/edit: the full-page form in edit mode. Records that can't be edited
 *  (closed, discontinued, view-only) show why instead of the form; the API enforces it. */
export function EditInitiativeView({ id }: { id: string }) {
  const si = useInitiative(id);
  const config = useConfig();
  const structure = useSalesStructure();

  if (si.isLoading || config.isLoading || structure.isLoading) return <ScreenState><LoadingState /></ScreenState>;
  const failed = si.isError ? si : config.isError ? config : structure.isError ? structure : null;
  if (failed || !si.data || !config.data || !structure.data) {
    return <ScreenState><QueryErrorState error={failed?.error ?? null} onRetry={() => (failed ?? si).refetch()} /></ScreenState>;
  }
  const reason = initiativeActionReasons(si.data).edit;
  if (reason) {
    return (
      <PageShell
        crumbs={[{ label: "Sales Initiatives", href: "/initiatives" }, { label: si.data.code, href: `/initiatives/${si.data.id}` }, { label: "Edit" }]}
        title={`Edit ${si.data.name}`}
      >
        <EmptyState>{reason}</EmptyState>
        <div className="mt-4">
          <Button asChild variant="outline">
            <Link href={`/initiatives/${si.data.id}`}>Back to the initiative</Link>
          </Button>
        </div>
      </PageShell>
    );
  }
  // Keyed by the saved version, so a save (or someone else's) restarts the comparison.
  return <InitiativePageForm key={si.data.updated_at} cfg={config.data} structure={structure.data} si={si.data} />;
}
