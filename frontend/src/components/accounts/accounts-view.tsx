"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";

import { ActivityFormDrawer, type ActivityPreset } from "@/components/activities/activity-form-drawer";
import { EmptyState } from "@/components/forms/empty-state";
import { GatedButton } from "@/components/forms/gated-button";
import { PaginationBar } from "@/components/forms/pagination-bar";
import { LoadingState, PageShell } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { useFitPageSize } from "@/hooks/use-fit-page-size";
import { useUrlFilter } from "@/hooks/use-url-filter";
import { useAccountSummary, useAccounts, type Account } from "@/lib/api/accounts";
import { SELLING_ROLES } from "@/lib/api/auth";
import { useRole } from "@/stores/session";
import { AccountFormDrawer } from "./account-form-drawer";
import { AccountGroupCards, GROUP_FILTERS, activeGroup } from "./account-group-cards";
import { AccountListFilters } from "./account-list-filters";
import { AccountsTable } from "./accounts-table";

/** /accounts (design-ideas/customers/Main.dc.html, REVIEW.md "Accounts › List"). */
export function AccountsView() {
  const router = useRouter();
  const role = useRole();
  const { filter, setFilter, patch } = useUrlFilter();
  const [skip, setSkip] = React.useState(0);
  const PAGE = useFitPageSize(72);
  const list = useAccounts(filter, skip, PAGE);
  const summary = useAccountSummary(filter);
  const [creating, setCreating] = React.useState(false);
  const [logging, setLogging] = React.useState<ActivityPreset | null>(null);
  const canSell = !!role && SELLING_ROLES.includes(role);

  const change = (p: Record<string, string>) => {
    setSkip(0);
    patch(p);
  };
  const newInitiative = (a: Account) =>
    router.push(`/initiatives/new?account=${a.id}&account_name=${encodeURIComponent(a.name)}`);

  return (
    <PageShell
      crumbs={[{ label: "Customers" }, { label: "Accounts" }]}
      title="Accounts"
      subtitle="Prospective and existing customer organisations"
      actions={
        <GatedButton reason={canSell ? null : "Only sales roles create accounts"} onClick={() => setCreating(true)}>
          <Plus className="size-4" /> New account
        </GatedButton>
      }
    >
      {summary.isError ? (
        <div className="mb-4"><QueryErrorState error={summary.error} onRetry={() => summary.refetch()} /></div>
      ) : (
        <AccountGroupCards cards={summary.data?.cards} value={activeGroup(filter)} onChange={(g) => change(GROUP_FILTERS[g])} />
      )}
      <AccountListFilters filter={filter} onChange={change} onReset={() => { setSkip(0); setFilter({}); }} />
      {list.isLoading ? (
        <LoadingState />
      ) : list.isError ? (
        <QueryErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data?.items.length ? (
        <EmptyState>No accounts match these filters.</EmptyState>
      ) : (
        <>
          <AccountsTable
            accounts={list.data.items}
            summary={summary.data}
            canSell={canSell}
            onLogActivity={(a) => setLogging({ context_type: "account", account_id: a.id, account_name: a.name })}
            onNewInitiative={newInitiative}
          />
          <PaginationBar skip={skip} limit={PAGE} total={list.data.total} onPageChange={setSkip} />
          <p className="mt-2 text-xs text-ink-muted">
            Customer value counts confirmed orders only. Draft orders waiting for a PO are flagged so a won deal never looks like a $0 customer.
          </p>
        </>
      )}
      <ActivityFormDrawer open={!!logging} activity={null} preset={logging ?? undefined} onClose={() => setLogging(null)} />
      <AccountFormDrawer open={creating} account={null} onClose={() => setCreating(false)} onSaved={(a) => router.push(`/accounts/${a.id}`)} />
    </PageShell>
  );
}
