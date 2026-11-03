"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";

import { EmptyState } from "@/components/forms/empty-state";
import { FilterToolbar, SearchFilter, SelectFilter } from "@/components/forms/filter-toolbar";
import { PaginationBar } from "@/components/forms/pagination-bar";
import { StatusBadge } from "@/components/forms/status-badge";
import { LoadingState, PageShell } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { useUrlFilter, type UrlFilter } from "@/hooks/use-url-filter";
import { useContacts } from "@/lib/api/accounts";
import { SELLING_ROLES } from "@/lib/api/auth";
import { useRole } from "@/stores/session";
import { ContactFormDrawer } from "./contact-form-drawer";

const PAGE = 25;

export function ContactsView() {
  const role = useRole();
  const { filter, setFilter, patch } = useUrlFilter();
  const [creating, setCreating] = React.useState(false);
  return (
    <PageShell
      crumbs={[{ label: "Customers" }, { label: "Contacts" }]}
      title="Contacts"
      subtitle="People at customer and prospect accounts. Each contact belongs to exactly one account."
      actions={
        <Button onClick={() => setCreating(true)} disabled={!role || !SELLING_ROLES.includes(role)}>
          <Plus className="size-4" /> New contact
        </Button>
      }
    >
      <FilterToolbar active={Object.values(filter).some(Boolean)} onReset={() => setFilter({})}>
        <SearchFilter aria-label="Search" placeholder="Name, email, designation or code…" value={filter.search ?? ""} onChange={(e) => patch({ search: e.target.value })} />
        <SelectFilter aria-label="Status" value={filter.status ?? ""} onChange={(e) => patch({ status: e.target.value })}>
          <option value="">Status [All]</option>
          <option value="Active">Active</option>
          <option value="Inactive">Inactive</option>
        </SelectFilter>
      </FilterToolbar>
      <ContactTable filter={filter} />
      <ContactFormDrawer open={creating} contact={null} onClose={() => setCreating(false)} />
    </PageShell>
  );
}

export function ContactTable({ filter, showAccount = true }: { filter: UrlFilter; showAccount?: boolean }) {
  const router = useRouter();
  const [skip, setSkip] = React.useState(0);
  const list = useContacts(filter, skip, PAGE);
  if (list.isLoading) return <LoadingState />;
  if (list.isError) return <QueryErrorState error={list.error} onRetry={() => list.refetch()} />;
  if (!list.data?.items.length) return <EmptyState>No contacts.</EmptyState>;
  return (
    <>
      <div className="overflow-x-auto rounded-lg border border-table-border bg-white">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-table-head-border bg-table-head-bg text-left text-xs font-bold tracking-wide text-table-head-fg uppercase">
              <th className="px-3 py-3">Name</th>
              {showAccount ? <th className="px-3 py-3">Account</th> : null}
              <th className="px-3 py-3">Designation · Department</th>
              <th className="px-3 py-3">Email / Phone</th>
              <th className="px-3 py-3">Account role</th>
              <th className="px-3 py-3">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-table-divider">
            {list.data.items.map((c) => (
              <tr key={c.id} className="cursor-pointer hover:bg-slate-50" onClick={() => router.push(`/contacts/${c.id}`)}>
                <td className="px-3 py-2.5">
                  <div className="font-semibold text-slate-900">{c.full_name}</div>
                  <div className="font-mono text-[11px] text-slate-400">{c.code}</div>
                </td>
                {showAccount ? (
                  <td className="px-3 py-2.5">
                    <Link href={`/accounts/${c.account_id}`} className="hover:underline" onClick={(e) => e.stopPropagation()}>{c.account_name}</Link>
                  </td>
                ) : null}
                <td className="px-3 py-2.5">{[c.designation, c.department].filter(Boolean).join(" · ") || "—"}</td>
                <td className="px-3 py-2.5 text-xs">{c.email ?? "—"}<div>{c.mobile ?? c.office_phone ?? ""}</div></td>
                <td className="px-3 py-2.5">{c.account_role || "—"}</td>
                <td className="px-3 py-2.5"><StatusBadge value={c.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <PaginationBar skip={skip} limit={PAGE} total={list.data.total} onPageChange={setSkip} />
    </>
  );
}
