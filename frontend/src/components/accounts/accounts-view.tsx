"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";

import { EmptyState } from "@/components/forms/empty-state";
import { FilterToolbar, SearchFilter, SelectFilter } from "@/components/forms/filter-toolbar";
import { PaginationBar } from "@/components/forms/pagination-bar";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { StatusBadge } from "@/components/forms/status-badge";
import { LoadingState, PageShell } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { useUrlFilter } from "@/hooks/use-url-filter";
import { ACCOUNT_STATUSES, LIFECYCLE_STATUSES, useAccounts } from "@/lib/api/accounts";
import { SELLING_ROLES } from "@/lib/api/auth";
import { useSalesStructure } from "@/lib/api/sales-structure";
import { formatDayMonYear } from "@/lib/format-date";
import { formatMoney } from "@/lib/money";
import { useRole } from "@/stores/session";
import { AccountFormDrawer } from "./account-form-drawer";

const PAGE = 25;

export function AccountsView() {
  const router = useRouter();
  const role = useRole();
  const structure = useSalesStructure().data;
  const { filter, setFilter, patch } = useUrlFilter();
  const [skip, setSkip] = React.useState(0);
  const list = useAccounts(filter, skip, PAGE);
  const [creating, setCreating] = React.useState(false);
  const canCreate = !!role && SELLING_ROLES.includes(role);
  const change = (p: Record<string, string>) => {
    setSkip(0);
    patch(p);
  };

  return (
    <PageShell
      crumbs={[{ label: "Customers" }, { label: "Accounts" }]}
      title="Accounts"
      subtitle="Prospective and existing customer organizations: status, lifecycle, engagement and value."
      actions={
        <Button onClick={() => setCreating(true)} disabled={!canCreate}>
          <Plus className="size-4" /> New account
        </Button>
      }
    >
      <FilterToolbar active={Object.values(filter).some(Boolean)} onReset={() => { setSkip(0); setFilter({}); }}>
        <SearchFilter aria-label="Search" placeholder="Name, code or HQ…" value={filter.search ?? ""} onChange={(e) => change({ search: e.target.value })} />
        <SelectFilter aria-label="Account Status" value={filter.account_status ?? ""} onChange={(e) => change({ account_status: e.target.value })}>
          <option value="">Account Status [All]</option>
          {ACCOUNT_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
        </SelectFilter>
        <SelectFilter aria-label="Lifecycle" value={filter.lifecycle_status ?? ""} onChange={(e) => change({ lifecycle_status: e.target.value })}>
          <option value="">Lifecycle [All]</option>
          {LIFECYCLE_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
        </SelectFilter>
        <SelectFilter aria-label="Engagement" value={filter.engagement_status ?? ""} onChange={(e) => change({ engagement_status: e.target.value })}>
          <option value="">Engagement [All]</option>
          <option value="Active">Active</option>
          <option value="Dormant">Dormant</option>
        </SelectFilter>
        <SelectFilter aria-label="Geography" value={filter.geography_id ?? ""} onChange={(e) => change({ geography_id: e.target.value })}>
          <option value="">Geography [All]</option>
          {(structure?.geographies ?? []).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </SelectFilter>
        <div className="w-52">
          <ResourcePicker className="h-9 text-sm" value={filter.owner_id || null} onChange={(id) => change({ owner_id: id ?? "" })} placeholder="Owner [All]" activeOnly={false} />
        </div>
      </FilterToolbar>
      {list.isLoading ? (
        <LoadingState />
      ) : list.isError ? (
        <QueryErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data?.items.length ? (
        <EmptyState>No accounts match these filters.</EmptyState>
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border border-table-border bg-white">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-table-head-border bg-table-head-bg text-left text-xs font-bold tracking-wide text-table-head-fg uppercase">
                  <th className="px-3 py-3">Account</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3 py-3">Lifecycle · Engagement</th>
                  <th className="px-3 py-3">Owner</th>
                  <th className="px-3 py-3 text-right">Open pipeline</th>
                  <th className="px-3 py-3 text-right">Customer Value</th>
                  <th className="px-3 py-3">Last interaction</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-table-divider">
                {list.data.items.map((a) => (
                  <tr key={a.id} className="cursor-pointer hover:bg-slate-50" onClick={() => router.push(`/accounts/${a.id}`)}>
                    <td className="px-3 py-2.5">
                      <div className="font-semibold text-slate-900">{a.name}{a.is_strategic ? <span className="ml-2 text-xs font-bold text-violet-700">★ Strategic</span> : null}</div>
                      <div className="text-xs text-slate-500">{[a.code, a.account_type, a.vertical_name, a.geography_name].filter(Boolean).join(" · ")}</div>
                    </td>
                    <td className="px-3 py-2.5"><StatusBadge value={a.account_status} /></td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap gap-1"><StatusBadge value={a.lifecycle_status} /><StatusBadge value={a.engagement_status} /></div>
                    </td>
                    <td className="px-3 py-2.5">{a.owner_name}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{formatMoney(a.open_pipeline)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{formatMoney(a.customer_value)}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap">{a.last_interaction_date ? formatDayMonYear(a.last_interaction_date) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <PaginationBar skip={skip} limit={PAGE} total={list.data.total} onPageChange={setSkip} />
        </>
      )}
      <AccountFormDrawer open={creating} account={null} onClose={() => setCreating(false)} onSaved={(a) => router.push(`/accounts/${a.id}`)} />
    </PageShell>
  );
}
