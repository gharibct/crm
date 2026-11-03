"use client";

import { EmptyState } from "@/components/forms/empty-state";
import { LoadingState, PageShell, ScreenState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { SELLING_ROLES } from "@/lib/api/auth";
import { useConfig } from "@/lib/api/config";
import { useSalesStructure } from "@/lib/api/sales-structure";
import { useRole } from "@/stores/session";
import type { InitiativePreset } from "./initiative-form-model";
import { InitiativePageForm } from "./initiative-page-form";

/** /initiatives/new: the full-page form in create mode (decision 2026-11-03, redesign). */
export function NewInitiativeView({ preset }: { preset?: InitiativePreset }) {
  const config = useConfig();
  const structure = useSalesStructure();
  const role = useRole();

  if (config.isLoading || structure.isLoading) return <ScreenState><LoadingState /></ScreenState>;
  if (config.isError || structure.isError || !config.data || !structure.data) {
    const failed = config.isError ? config : structure;
    return <ScreenState><QueryErrorState error={failed.error} onRetry={() => failed.refetch()} /></ScreenState>;
  }
  if (!role || !SELLING_ROLES.includes(role)) {
    return (
      <PageShell crumbs={[{ label: "Sales Initiatives", href: "/initiatives" }, { label: "New" }]} title="New sales initiative">
        <EmptyState>Only sales roles (Salesperson, Sales Manager, Sales Head, Administrator) create Sales Initiatives.</EmptyState>
      </PageShell>
    );
  }
  return <InitiativePageForm cfg={config.data} structure={structure.data} preset={preset} />;
}
