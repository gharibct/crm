"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Plus } from "lucide-react";

import { EmptyState } from "@/components/forms/empty-state";
import { FilterToolbar, SearchFilter, SelectFilter } from "@/components/forms/filter-toolbar";
import { Segmented } from "@/components/forms/form-primitives";
import { PaginationBar } from "@/components/forms/pagination-bar";
import { StatusBadge } from "@/components/forms/status-badge";
import { LoadingState, PageShell } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { useFitPageSize } from "@/hooks/use-fit-page-size";
import { useUrlFilter, type UrlFilter } from "@/hooks/use-url-filter";
import { useContactCoverage, useContacts, type Contact } from "@/lib/api/accounts";
import { SELLING_ROLES } from "@/lib/api/auth";
import { lookupsOf, useConfig, type Lookup } from "@/lib/api/config";
import { cn } from "@/lib/utils";
import { useRole } from "@/stores/session";
import { ContactFormDrawer } from "./contact-form-drawer";
import { ContactPreviewPanel } from "./contact-preview-panel";

type View = "account" | "list";
const VIEWS = [
  { value: "account", label: "By account" },
  { value: "list", label: "List" },
] as const;

// /contacts (design-ideas/customers/Contacts.dc.html, REVIEW items 18-20): filters by role and status,
// search that reaches the account name, a By account / List switch with role coverage per account,
// the "no decision maker" banner and a preview panel for the selected person.
export function ContactsView() {
  const role = useRole();
  const { filter, setFilter, patch } = useUrlFilter();
  const [creating, setCreating] = React.useState(false);
  const [editing, setEditing] = React.useState(false);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const cfg = useConfig().data;
  const coverage = useContactCoverage().data;
  const view: View = filter.view === "list" ? "list" : "account";
  const onlyGaps = filter.coverage_gap === "true";
  const PAGE = useFitPageSize(64);
  const serverFilter = React.useMemo(() => Object.fromEntries(Object.entries(filter).filter(([k]) => k !== "view")), [filter]);
  // The page offset belongs to one filter + view: changing either starts again at page one.
  const pageKey = `${view}|${JSON.stringify(serverFilter)}`;
  const [paging, setPaging] = React.useState({ key: pageKey, skip: 0 });
  const skip = paging.key === pageKey ? paging.skip : 0;
  const setSkip = (next: number) => setPaging({ key: pageKey, skip: next });
  const list = useContacts(view === "account" ? { ...serverFilter, group_by_account: "true" } : serverFilter, skip, PAGE);
  const items = list.data?.items ?? [];
  const selected = items.find((c) => c.id === selectedId) ?? items[0] ?? null;
  const keyRoles = lookupsOf(cfg, "CONTACT_ROLE").filter((r) => r.is_key_role);
  const groups = view === "account" ? groupByAccount(items) : [{ accountId: "", name: "", people: items }];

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
      <FilterToolbar active={Object.keys(serverFilter).some((k) => serverFilter[k])} onReset={() => setFilter(view === "list" ? { view: "list" } : {})}>
        <SearchFilter aria-label="Search" placeholder="Name, email, designation or account" value={filter.search ?? ""} onChange={(e) => patch({ search: e.target.value })} />
        <SelectFilter aria-label="Role" value={filter.account_role_id ?? ""} onChange={(e) => patch({ account_role_id: e.target.value })}>
          <option value="">Role [All]</option>
          {lookupsOf(cfg, "CONTACT_ROLE", true).map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
        </SelectFilter>
        <SelectFilter aria-label="Status" width="sm" value={filter.status ?? ""} onChange={(e) => patch({ status: e.target.value })}>
          <option value="">Status [All]</option>
          <option value="Active">Active</option>
          <option value="Inactive">Inactive</option>
        </SelectFilter>
        <Segmented<View> className="ml-auto h-9" options={VIEWS} value={view} onChange={(v) => patch({ view: v === "list" ? "list" : "" })} />
      </FilterToolbar>

      {coverage && (coverage.gap_accounts > 0 || onlyGaps) ? (
        <div role="status" className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-warning-border bg-warning-wash px-3.5 py-2.5 text-[13px] text-warning">
          <span className="flex-1">
            <b>{coverage.gap_accounts} Approved account{coverage.gap_accounts === 1 ? " has" : "s have"} no active decision maker</b> (no active contact in a key role).
          </span>
          <Button size="sm" variant="outline" className="border-warning bg-surface text-warning" onClick={() => patch({ coverage_gap: onlyGaps ? "" : "true" })}>
            {onlyGaps ? "Show all accounts" : "Show only these"}
          </Button>
        </div>
      ) : null}

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex min-w-0 flex-col gap-3">
          {list.isLoading ? (
            <LoadingState />
          ) : list.isError ? (
            <QueryErrorState error={list.error} onRetry={() => list.refetch()} />
          ) : !items.length ? (
            <EmptyState>No contacts match.</EmptyState>
          ) : (
            <>
              {groups.map((g) => (
                <section key={g.accountId || "all"} aria-label={g.name || "All contacts"} className="overflow-hidden rounded-xl border border-line bg-surface">
                  {view === "account" ? <GroupHeader name={g.name} accountId={g.accountId} people={g.people} keyRoles={keyRoles} /> : null}
                  <ul>
                    {g.people.map((c) => (
                      <PersonRow key={c.id} c={c} on={c.id === selected?.id} showAccount={view === "list"} onPick={() => setSelectedId(c.id)} />
                    ))}
                  </ul>
                </section>
              ))}
              <PaginationBar skip={skip} limit={PAGE} total={list.data?.total ?? 0} onPageChange={setSkip} />
            </>
          )}
        </div>
        {selected ? <ContactPreviewPanel key={selected.id} contact={selected} onEdit={() => setEditing(true)} /> : null}
      </div>

      <ContactFormDrawer open={creating} contact={null} onClose={() => setCreating(false)} />
      <ContactFormDrawer open={editing && !!selected} contact={selected} onClose={() => setEditing(false)} />
    </PageShell>
  );
}

type Group = { accountId: string; name: string; people: Contact[] };

/** The server returns the page ordered by account, so consecutive rows of one account form a group. */
function groupByAccount(items: Contact[]): Group[] {
  const groups: Group[] = [];
  for (const c of items) {
    const last = groups[groups.length - 1];
    if (last && last.accountId === c.account_id) last.people.push(c);
    else groups.push({ accountId: c.account_id, name: c.account_name, people: [c] });
  }
  return groups;
}

/** Role coverage of the account: each key role is covered by an Active contact or shown as a dashed gap. */
function GroupHeader({ name, accountId, people, keyRoles }: { name: string; accountId: string; people: Contact[]; keyRoles: Lookup[] }) {
  const covered = new Set(people[0]?.account_covered_roles ?? []);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line-soft bg-surface-subtle px-4 py-2.5">
      <Link href={`/accounts/${accountId}`} className="font-bold text-ink hover:text-link hover:underline">{name}</Link>
      <span className="text-xs text-ink-muted tabular-nums">{people.length} on this page</span>
      <span className="ml-auto flex flex-wrap gap-1.5">
        {keyRoles.map((r) =>
          covered.has(r.label) ? (
            <span key={r.id} className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-2 py-0.5 text-[11px] font-bold text-brand-dark">
              <Check className="size-3" aria-hidden /> {r.label}
            </span>
          ) : (
            <span key={r.id} className="inline-flex items-center gap-1 rounded-full border border-dashed border-warning-border bg-warning-wash px-2 py-0.5 text-[11px] font-bold text-warning">
              <Plus className="size-3" aria-hidden /> Needs a {r.label.toLowerCase()}
            </span>
          )
        )}
      </span>
    </div>
  );
}

function PersonRow({ c, on, showAccount, onPick }: { c: Contact; on: boolean; showAccount: boolean; onPick: () => void }) {
  return (
    <li className="border-t border-line-soft first:border-t-0">
      <button
        type="button"
        onClick={onPick}
        aria-pressed={on}
        className={cn(
          "grid w-full grid-cols-[34px_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1.5fr)_auto] items-center gap-3 px-4 py-2.5 text-left",
          on ? "bg-brand-wash shadow-[inset_3px_0_0_var(--color-brand)]" : "bg-surface hover:bg-surface-subtle"
        )}
      >
        <span aria-hidden className={cn("flex size-[34px] items-center justify-center rounded-full text-xs font-bold", on ? "bg-brand text-white" : "bg-brand-soft text-brand-dark")}>
          {`${c.first_name[0] ?? ""}${c.last_name[0] ?? ""}`.toUpperCase()}
        </span>
        <span className="min-w-0">
          <span className="block truncate font-semibold text-ink">{c.full_name}</span>
          <span className="block truncate text-xs text-ink-muted">{[c.designation, c.department, showAccount ? c.account_name : ""].filter(Boolean).join(" · ") || "—"}</span>
        </span>
        <span className="min-w-0">
          {c.account_role ? (
            <span className="inline-block rounded-full bg-brand-soft px-2 py-px text-[11px] font-bold whitespace-nowrap text-brand-dark">{c.account_role}</span>
          ) : (
            <span className="text-xs text-ink-muted">No role</span>
          )}
        </span>
        <span className="truncate text-xs text-ink-body">{c.email ?? "—"}</span>
        <StatusBadge value={c.status} />
      </button>
    </li>
  );
}

/** The plain table on the account page's Contacts tab. */
export function ContactTable({ filter, showAccount = true }: { filter: UrlFilter; showAccount?: boolean }) {
  const router = useRouter();
  const [skip, setSkip] = React.useState(0);
  const rows = useFitPageSize(58);
  const list = useContacts(filter, skip, rows);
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
      <PaginationBar skip={skip} limit={rows} total={list.data.total} onPageChange={setSkip} />
    </>
  );
}
