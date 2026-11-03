"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Plus, Search } from "lucide-react";

import { EmptyState } from "@/components/forms/empty-state";
import { PaginationBar } from "@/components/forms/pagination-bar";
import { RegisterTable, type RegisterColumn } from "@/components/forms/register-table";
import { LoadingState, PageShell } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useAccounts, useContacts, type Account, type Contact } from "@/lib/api/accounts";
import { SELLING_ROLES } from "@/lib/api/auth";
import { useConfig } from "@/lib/api/config";
import { formatMoney } from "@/lib/money";
import { useRole } from "@/stores/session";
import { AccountFormDrawer } from "./account-form-drawer";
import { ContactFormDrawer } from "./contact-form-drawer";

const PAGE_SIZE = 20;

function useSearchPaging() {
  const [search, setSearch] = React.useState("");
  const [skip, setSkip] = React.useState(0);
  const debounced = useDebouncedValue(search, 300);
  return {
    search,
    debounced,
    skip,
    setSkip,
    onSearch: (v: string) => {
      setSearch(v);
      setSkip(0);
    },
  };
}

function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <div className="relative mb-4 w-80">
      <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
      <Input aria-label="Search" placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} className="h-11 pl-9" />
    </div>
  );
}

export function AccountsView() {
  const router = useRouter();
  const role = useRole();
  const config = useConfig();
  const currency = config.data?.settings.base_currency ?? "INR";
  const s = useSearchPaging();
  const [creating, setCreating] = React.useState(false);
  const list = useAccounts({ search: s.debounced, skip: s.skip, limit: PAGE_SIZE });
  const canCreate = !!role && SELLING_ROLES.includes(role);

  const columns: RegisterColumn<Account>[] = [
    { key: "name", label: "Account", render: (a) => <span className="font-semibold">{a.name}</span> },
    { key: "industry", label: "Industry" },
    { key: "geography", label: "Geography" },
    { key: "city", label: "City" },
    { key: "owner_name", label: "Owner" },
    { key: "contact_count", label: "Contacts", align: "right", render: (a) => a.contact_count },
    { key: "open_opportunity_count", label: "Open deals", align: "right", render: (a) => a.open_opportunity_count },
    { key: "open_pipeline", label: "Open pipeline", align: "right", render: (a) => formatMoney(a.open_pipeline, currency) },
  ];

  return (
    <PageShell
      crumbs={[{ label: "Home", href: "/dashboard" }, { label: "Accounts" }]}
      title="Accounts"
      subtitle="Customer organisations, shared across the sales team."
      actions={
        <Button onClick={() => setCreating(true)} disabled={!canCreate} title={canCreate ? undefined : "Only sales roles create accounts"}>
          <Plus className="size-4" /> New account
        </Button>
      }
    >
      <SearchBox value={s.search} onChange={s.onSearch} placeholder="Search name, city, industry…" />
      {list.isError ? (
        <QueryErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : list.isPending ? (
        <LoadingState />
      ) : list.data.total === 0 && !s.debounced ? (
        <EmptyState>No accounts yet.</EmptyState>
      ) : (
        <>
          <RegisterTable items={list.data.items} columns={columns} emptyLabel="No accounts match." onRowClick={(a) => router.push(`/accounts/${a.id}`)} />
          <PaginationBar skip={s.skip} limit={PAGE_SIZE} total={list.data.total} onPageChange={s.setSkip} />
        </>
      )}
      <AccountFormDrawer open={creating} account={null} onClose={() => setCreating(false)} onSaved={(a) => router.push(`/accounts/${a.id}`)} />
    </PageShell>
  );
}

export function ContactsView() {
  const router = useRouter();
  const role = useRole();
  const s = useSearchPaging();
  const [creating, setCreating] = React.useState(false);
  const list = useContacts({ search: s.debounced, skip: s.skip, limit: PAGE_SIZE });
  const canCreate = !!role && SELLING_ROLES.includes(role);

  const columns: RegisterColumn<Contact>[] = [
    { key: "name", label: "Name", render: (c) => <span className="font-semibold">{c.name}</span> },
    { key: "designation", label: "Designation" },
    { key: "account_name", label: "Account" },
    { key: "email", label: "Email" },
    { key: "phone", label: "Phone" },
  ];

  return (
    <PageShell
      crumbs={[{ label: "Home", href: "/dashboard" }, { label: "Contacts" }]}
      title="Contacts"
      subtitle="People at customer accounts."
      actions={
        <Button onClick={() => setCreating(true)} disabled={!canCreate} title={canCreate ? undefined : "Only sales roles create contacts"}>
          <Plus className="size-4" /> New contact
        </Button>
      }
    >
      <SearchBox value={s.search} onChange={s.onSearch} placeholder="Search name, email, account…" />
      {list.isError ? (
        <QueryErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : list.isPending ? (
        <LoadingState />
      ) : list.data.total === 0 && !s.debounced ? (
        <EmptyState>No contacts yet.</EmptyState>
      ) : (
        <>
          <RegisterTable items={list.data.items} columns={columns} emptyLabel="No contacts match." onRowClick={(c) => router.push(`/contacts/${c.id}`)} />
          <PaginationBar skip={s.skip} limit={PAGE_SIZE} total={list.data.total} onPageChange={s.setSkip} />
        </>
      )}
      <ContactFormDrawer open={creating} contact={null} onClose={() => setCreating(false)} />
    </PageShell>
  );
}
