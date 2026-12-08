"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Pencil, Plus } from "lucide-react";

import { ExportButton } from "@/components/forms/export-button";
import { FilterToolbar, SearchFilter, SegmentFilter, SelectFilter, alwaysShownChip, type FilterChip } from "@/components/forms/filter-toolbar";
import { GatedButton } from "@/components/forms/gated-button";
import { Empty, Pager, ROW, SortTh, TD } from "@/components/shared/glass-kit";
import { LoadingState } from "@/components/shared/page-shell";
import { ScopeTiles } from "@/components/shared/scope-tiles";
import { DashboardHeader } from "@/components/shared/page-header";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { useFitPageSizeBelow } from "@/hooks/use-fit-page-size";
import { FILTER_ALL, useUrlFilter, withoutAll, type UrlFilter } from "@/hooks/use-url-filter";
import { ACCOUNT_STATUSES, LIFECYCLE_STATUSES, fetchAllContacts, useContactSummary, useContacts, type Contact, type ContactSummary } from "@/lib/api/accounts";
import { lookupsOf, useConfig, type Lookup } from "@/lib/api/config";
import type { ExportColumn } from "@/lib/export";
import { cn } from "@/lib/utils";
import { useCan } from "@/stores/session";
import { CHIP, ContactLine, ContactStatusChip, RoleChip } from "./contact-parts";

// /contacts (decision 2026-11-24, aligned with the Accounts search page): one filter row with the contact's account
// (lifecycle, account status, engagement) and the contact itself (contact status, role), "Showing:" bubbles that
// always name the four status filters, a By account view (default, decision 2026-11-24: each account row shows its
// contact count and key-role coverage, each person with an Edit action) and a List view (rows fit the window).
// KPI tiles over the list (like Accounts) filter by key-role holders, people with no role, and accounts with no
// decision maker; the view switch sits at the right of the "Showing:" line.
// The name opens the contact record; no side panel.

const EXPORT_COLUMNS: ExportColumn<Contact>[] = [
  { header: "ID", value: (c) => c.code },
  { header: "First name", value: (c) => c.first_name },
  { header: "Last name", value: (c) => c.last_name },
  { header: "Account", value: (c) => c.account_name },
  { header: "Account status", value: (c) => c.account_status },
  { header: "Designation", value: (c) => c.designation },
  { header: "Department", value: (c) => c.department },
  { header: "Role", value: (c) => c.account_role },
  { header: "Email", value: (c) => c.email },
  { header: "Mobile", value: (c) => c.mobile },
  { header: "Office phone", value: (c) => c.office_phone },
  { header: "Contact status", value: (c) => c.status },
];

type View = "list" | "account";
// The list opens on contacts at Active (engaged) accounts; the other status filters start at All. "all" is the
// explicit [All] choice, kept in the URL because an empty value would fall back to the default.
const DEFAULTS: UrlFilter = {
  lifecycle_status: FILTER_ALL,
  account_status: FILTER_ALL,
  engagement_status: "Active",
  status: FILTER_ALL,
};
const DEFAULTED = Object.keys(DEFAULTS);
const OPTIONAL = ["search", "account_role_id", "coverage_gap", "key_role", "no_role"];

// Each tile sets the three filters the tiles own and clears the others (as the Accounts tiles do).
type Tile = keyof ContactSummary["cards"];
const TILE_FILTERS: Record<Tile, UrlFilter> = {
  all: { key_role: "", no_role: "", coverage_gap: "" },
  key_role: { key_role: "true", no_role: "", coverage_gap: "" },
  no_role: { key_role: "", no_role: "true", coverage_gap: "" },
  gap: { key_role: "", no_role: "", coverage_gap: "true" },
};
const activeTile = (f: UrlFilter): Tile | "" =>
  (Object.keys(TILE_FILTERS) as Tile[]).find((t) => Object.entries(TILE_FILTERS[t]).every(([k, v]) => (f[k] ?? "") === v)) ?? "";
// By account pages 5 people at a time (user decision 2026-11-24): with the account rows in between, more would
// push the pager below the window. Fixed rather than fitted, because the number of account rows per page varies.
const BY_ACCOUNT_PAGE = 5;
// List rows are 64px (h-16) + a 1px rule. Under the first row's top, besides rows: header row, pager, card and
// page bottom padding and a small margin.
const ROW_HEIGHT = 65;
const BELOW_ROWS = 160;

export function ContactsView() {
  const router = useRouter();
  const cfg = useConfig().data;
  const { filter, setFilter, patch } = useUrlFilter(DEFAULTS);
  const view: View = filter.view === "list" ? "list" : "account";
  const serverFilter = React.useMemo(
    () => withoutAll(Object.fromEntries(Object.entries(filter).filter(([k]) => DEFAULTED.includes(k) || OPTIONAL.includes(k))), DEFAULTED),
    [filter],
  );

  const gridRef = React.useRef<HTMLElement>(null);
  const fitted = useFitPageSizeBelow(gridRef, ROW_HEIGHT, {
    below: BELOW_ROWS,
  });
  const perPage = view === "list" ? fitted : BY_ACCOUNT_PAGE;
  // The page offset belongs to one filter + view: changing either starts again at page one.
  const pageKey = `${view}|${JSON.stringify(serverFilter)}`;
  const [paging, setPaging] = React.useState({ key: pageKey, skip: 0 });
  const rawSkip = paging.key === pageKey ? paging.skip : 0;
  const skip = Math.floor(rawSkip / perPage) * perPage;
  const setSkip = (next: number) => setPaging({ key: pageKey, skip: next });

  const list = useContacts(view === "account" ? { ...serverFilter, group_by_account: "true" } : serverFilter, skip, perPage);
  const summary = useContactSummary(serverFilter);
  const cards = summary.data?.cards;
  const items = list.data?.items ?? [];
  const total = list.data?.total ?? 0;
  const keyRoles = lookupsOf(cfg, "CONTACT_ROLE").filter((r) => r.is_key_role);
  const isKey = (label: string) => keyRoles.some((r) => r.label === label);
  const canSell = useCan("contact.create");

  const change = (p: UrlFilter) => patch(p);
  const changed = DEFAULTED.some((k) => (filter[k] || FILTER_ALL) !== DEFAULTS[k]) || OPTIONAL.some((k) => Boolean(filter[k]));
  // Reset returns to the launch filters and keeps the chosen view.
  const reset = () => setFilter(view === "list" ? { view: "list" } : {});
  const roles = lookupsOf(cfg, "CONTACT_ROLE", true);

  const chips: FilterChip[] = [
    alwaysShownChip(filter, "lifecycle_status", "Account lifecycle", change),
    alwaysShownChip(filter, "account_status", "Account status", change),
    alwaysShownChip(filter, "engagement_status", "Account engagement", change),
    alwaysShownChip(filter, "status", "Contact status", change),
    ...(filter.account_role_id
      ? [
          {
            key: "account_role_id",
            label: `Role: ${roles.find((r) => r.id === filter.account_role_id)?.label ?? "…"}`,
            onRemove: () => change({ account_role_id: "" }),
          },
        ]
      : []),
    ...(filter.search
      ? [
          {
            key: "search",
            label: `Search: ${filter.search}`,
            onRemove: () => change({ search: "" }),
          },
        ]
      : []),
    ...(filter.key_role ? [{ key: "key_role", label: "Key-role holders", onRemove: () => change({ key_role: "" }) }] : []),
    ...(filter.no_role ? [{ key: "no_role", label: "No role yet", onRemove: () => change({ no_role: "" }) }] : []),
    ...(filter.coverage_gap ? [{ key: "coverage_gap", label: "No decision maker", onRemove: () => change({ coverage_gap: "" }) }] : []),
  ];

  return (
    <main className="min-w-0 flex-1 px-4 pb-10 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-[1400px]">
        <DashboardHeader
          eyebrow="Contacts"
          meta="People at customer and prospect accounts, one account each."
          actions={
            <>
              <ExportButton
                title="Contacts"
                columns={EXPORT_COLUMNS}
                rows={() => fetchAllContacts(view === "account" ? { ...serverFilter, group_by_account: "true" } : serverFilter)}
                disabled={!total}
              />
              <GatedButton reason={canSell ? null : "Your role doesn't add contacts"} onClick={() => router.push("/contacts/new?from=contacts")}>
                <Plus className="size-4" /> New contact
              </GatedButton>
            </>
          }
        />

        <FilterToolbar
          active={changed}
          onReset={reset}
          chips={chips}
          chipsAside={
            <div className="flex flex-wrap items-center gap-2">
              <ExportButton
                size="sm"
                title="Contacts"
                columns={EXPORT_COLUMNS}
                rows={() => fetchAllContacts(view === "account" ? { ...serverFilter, group_by_account: "true" } : serverFilter)}
                disabled={!total}
              />
              <SegmentFilter<View>
                label="View"
                value={view}
                onChange={(v) => change({ view: v === "list" ? "list" : "" })}
                options={[
                  { value: "account", label: "By account" },
                  { value: "list", label: "List" },
                ]}
              />
            </div>
          }
        >
          <SearchFilter
            aria-label="Search contacts"
            placeholder="Name, email, title or account"
            value={filter.search ?? ""}
            onChange={(e) => change({ search: e.target.value })}
          />
          <SelectFilter
            aria-label="Account lifecycle"
            value={filter.lifecycle_status || FILTER_ALL}
            onChange={(e) => change({ lifecycle_status: e.target.value })}
          >
            <option value={FILTER_ALL}>Account Lifecycle [All]</option>
            {LIFECYCLE_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </SelectFilter>
          <SelectFilter
            aria-label="Account status"
            value={filter.account_status || FILTER_ALL}
            onChange={(e) => change({ account_status: e.target.value })}
          >
            <option value={FILTER_ALL}>Account Status [All]</option>
            {ACCOUNT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </SelectFilter>
          <SelectFilter
            aria-label="Account engagement"
            value={filter.engagement_status || FILTER_ALL}
            onChange={(e) => change({ engagement_status: e.target.value })}
          >
            <option value={FILTER_ALL}>Account Engagement [All]</option>
            <option value="Active">Active</option>
            <option value="Dormant">Dormant</option>
          </SelectFilter>
          <SelectFilter
            aria-label="Contact status"
            width="sm"
            value={filter.status || FILTER_ALL}
            onChange={(e) => change({ status: e.target.value })}
          >
            <option value={FILTER_ALL}>Contact Status [All]</option>
            <option value="Active">Active</option>
            <option value="Inactive">Inactive</option>
          </SelectFilter>
          <SelectFilter aria-label="Role" value={filter.account_role_id ?? ""} onChange={(e) => change({ account_role_id: e.target.value })}>
            <option value="">Role [All]</option>
            {roles.map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </SelectFilter>
        </FilterToolbar>

        {summary.isError ? (
          <QueryErrorState error={summary.error} onRetry={() => summary.refetch()} />
        ) : (
          <ScopeTiles<Tile>
            label="Contact scope"
            value={activeTile(filter)}
            onChange={(t) => change(TILE_FILTERS[t])}
            tiles={[
              { key: "all", label: "All contacts", sub: "Under the filters above", count: cards?.all },
              { key: "key_role", label: "Key-role holders", sub: keyRoles.map((r) => r.label).join(", ") || "No key role configured", count: cards?.key_role },
              { key: "no_role", label: "No role yet", sub: "No account-level role", count: cards?.no_role },
              {
                key: "gap",
                label: "No decision maker",
                sub: summary.data ? `People at ${summary.data.gap_accounts} ${summary.data.gap_accounts === 1 ? "account" : "accounts"} without one` : "…",
                count: cards?.gap,
                warn: true,
              },
            ]}
          />
        )}

        <section
          ref={gridRef}
          aria-label="Contacts"
          className={cn(
            "mt-4",
            view === "list" &&
              "flex min-w-0 flex-col rounded-card border border-glass-line bg-glass-card pb-4 shadow-card backdrop-blur-[var(--blur-card)]",
          )}
        >
          {list.isLoading ? (
            <LoadingState />
          ) : list.isError ? (
            <div className="p-5">
              <QueryErrorState error={list.error} onRetry={() => list.refetch()} />
            </div>
          ) : !items.length ? (
            <div
              className={cn(view === "account" && "rounded-card border border-glass-line bg-glass-card shadow-card backdrop-blur-[var(--blur-card)]")}
            >
              <Empty title="No contacts here">
                Nothing matches these filters.
                {changed ? (
                  <>
                    <br />
                    <button type="button" onClick={reset} className="font-medium text-link hover:underline">
                      Clear filters
                    </button>
                  </>
                ) : null}
              </Empty>
            </div>
          ) : view === "list" ? (
            <>
              <ContactListTable items={items} isKey={isKey} />
              <Pager skip={skip} limit={perPage} total={total} onPage={setSkip} />
            </>
          ) : (
            <div className="flex min-w-0 flex-col gap-4">
              {groupByAccount(items).map((g) => (
                <AccountGroup key={g.accountId} group={g} keyRoles={keyRoles} isKey={isKey} />
              ))}
              {total > perPage ? <Pager skip={skip} limit={perPage} total={total} onPage={setSkip} /> : null}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

type Group = {
  accountId: string;
  name: string;
  status: Contact["account_status"];
  people: Contact[];
};

/** The server returns the page ordered by account, so consecutive rows of one account form a group. */
function groupByAccount(items: Contact[]): Group[] {
  const groups: Group[] = [];
  for (const c of items) {
    const last = groups[groups.length - 1];
    if (last && last.accountId === c.account_id) last.people.push(c);
    else
      groups.push({
        accountId: c.account_id,
        name: c.account_name,
        status: c.account_status,
        people: [c],
      });
  }
  return groups;
}

const TAG = "inline-flex h-[22px] items-center gap-1 rounded-pill px-2 text-2xs font-semibold whitespace-nowrap";

/** The account's status beside its name when it isn't Approved, so it isn't mistaken for the contact's status. */
function AccountStatusTag({ status }: { status: Contact["account_status"] }) {
  if (!status || status === "Approved") return null;
  return (
    <span className={cn(CHIP, "bg-warning-soft text-warning")} title="Account status">
      Account {status}
    </span>
  );
}

function AccountGroup({ group: g, keyRoles, isKey }: { group: Group; keyRoles: Lookup[]; isKey: (label: string) => boolean }) {
  const router = useRouter();
  // Coverage comes from the server (Active contacts in each role at the account), so it holds even when the
  // filters hide some of the account's people.
  const covered = new Set(g.people[0]?.account_covered_roles ?? []);
  const n = g.people.length;
  // The server's count under the same filters; a page boundary can split the people, so say how many are here.
  const count = g.people[0]?.account_group_count ?? n;
  return (
    <section aria-label={g.name} className="overflow-hidden rounded-card border border-glass-line bg-glass-card shadow-card backdrop-blur-[var(--blur-card)]">
      {/* The account row is tinted so it reads as the group's heading, not another person. */}
      <div className="flex min-h-12 flex-wrap items-center gap-2 bg-tint px-5 py-3">
        <Link href={`/accounts/${g.accountId}`} className="text-md leading-tight font-semibold text-ink hover:text-link hover:underline">
          {g.name}
        </Link>
        <AccountStatusTag status={g.status} />
        <span className="inline-flex h-[22px] items-center rounded-pill bg-surface px-2 text-xs font-semibold text-ink-body tabular-nums">
          {count} contact{count === 1 ? "" : "s"}
        </span>
        {count > n ? <small className="text-xs text-ink-muted tabular-nums">{n} on this page</small> : null}
        <span className="flex-1" />
        {keyRoles.map((r) =>
          covered.has(r.label) ? (
            <span key={r.id} className={cn(TAG, "bg-success-soft text-success")}>
              <Check className="size-3" strokeWidth={2.6} aria-hidden /> {r.label}
            </span>
          ) : (
            <span key={r.id} className={cn(TAG, "bg-warning-soft text-warning")}>
              <Plus className="size-3" strokeWidth={2.6} aria-hidden /> Needs a {r.label.toLowerCase()}
            </span>
          ),
        )}
      </div>
      {g.people.map((c) => (
        <div
          key={c.id}
          role="link"
          tabIndex={0}
          onClick={() => router.push(`/contacts/${c.id}`)}
          onKeyDown={(e) => e.key === "Enter" && router.push(`/contacts/${c.id}`)}
          className="grid min-h-16 w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-4 border-t border-line px-5 py-2.5 hover:bg-surface-subtle md:grid-cols-[minmax(0,1.4fr)_minmax(0,.9fr)_minmax(0,1.3fr)_auto_auto]"
        >
          <ContactLine c={c} />
          <span className="hidden md:block">
            <RoleChip role={c.account_role} keyRole={isKey(c.account_role)} />
          </span>
          <span className="hidden truncate text-sm text-ink-body md:block">{c.email ?? c.mobile ?? c.office_phone ?? "No email or phone"}</span>
          <span className="justify-self-end">
            <ContactStatusChip status={c.status} />
          </span>
          <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
            <EditContactButton c={c} />
          </span>
        </div>
      ))}
    </section>
  );
}

/** Edit quick action on a contact row (List and By account); disabled with the reason when the user can't edit. */
function EditContactButton({ c }: { c: Contact }) {
  const router = useRouter();
  return (
    <GatedButton
      variant="ghost"
      size="icon-sm"
      aria-label={`Edit ${c.full_name}`}
      title="Edit contact"
      reason={c.can_edit ? null : "Only the account's owner, their manager or sales leadership can edit its contacts"}
      onClick={() => router.push(`/contacts/${c.id}/edit`)}
    >
      <Pencil className="size-4" />
    </GatedButton>
  );
}

function ContactListTable({ items, isKey }: { items: Contact[]; isKey: (label: string) => boolean }) {
  const router = useRouter();
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[900px] table-fixed border-collapse text-sm">
        <colgroup>
          <col className="w-[26%]" />
          <col className="w-[22%]" />
          <col className="w-[14%]" />
          <col className="w-[20%]" />
          <col className="w-[10%]" />
          <col className="w-[8%]" />
        </colgroup>
        <thead className="border-b border-line">
          <tr>
            <SortTh label="Contact" />
            <SortTh label="Account" />
            <SortTh label="Role" />
            <SortTh label="Email / phone" />
            <SortTh label="Contact status" />
            <SortTh label="Quick actions" right />
          </tr>
        </thead>
        <tbody>
          {items.map((c) => (
            <tr key={c.id} className={ROW} onClick={() => router.push(`/contacts/${c.id}`)}>
              <td className={cn(TD, "h-16 py-2.5")}>
                <Link href={`/contacts/${c.id}`} onClick={(e) => e.stopPropagation()} className="block min-w-0 hover:[&_div]:text-link">
                  <ContactLine c={c} />
                </Link>
              </td>
              <td className={cn(TD, "h-16 py-2.5")}>
                <Link
                  href={`/accounts/${c.account_id}`}
                  onClick={(e) => e.stopPropagation()}
                  className="block truncate text-ink-body hover:text-link hover:underline"
                  title={c.account_name}
                >
                  {c.account_name}
                </Link>
                <div className="mt-0.5">
                  <AccountStatusTag status={c.account_status} />
                </div>
              </td>
              <td className={cn(TD, "h-16 py-2.5")}>
                <RoleChip role={c.account_role} keyRole={isKey(c.account_role)} />
              </td>
              <td className={cn(TD, "h-16 py-2.5")}>
                <div className="truncate text-ink-body">{c.email ?? c.mobile ?? c.office_phone ?? "No email or phone"}</div>
              </td>
              <td className={cn(TD, "h-16 py-2.5")}>
                <ContactStatusChip status={c.status} />
              </td>
              <td className={cn(TD, "h-16 py-2.5 text-right")} onClick={(e) => e.stopPropagation()}>
                <EditContactButton c={c} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The account record's Contacts tab (Designed by dev, from the Contacts list's rows): one glass card with Add
 *  contact, the people at the account (name, role, email, status; the name opens the contact) and a pager. */
export function AccountContactsCard({ accountId, addReason, onAdd }: { accountId: string; addReason: string | null; onAdd: () => void }) {
  const cfg = useConfig().data;
  const [skip, setSkip] = React.useState(0);
  const list = useContacts({ account_id: accountId }, skip, ACCOUNT_PAGE);
  const keyRoles = lookupsOf(cfg, "CONTACT_ROLE").filter((r) => r.is_key_role);
  const isKey = (label: string) => keyRoles.some((r) => r.label === label);
  return (
    <section
      aria-label="Contacts"
      className="rounded-card border border-glass-line bg-glass-card pt-5 pb-4 shadow-card backdrop-blur-[var(--blur-card)] sm:pt-6"
    >
      <div className="mb-3 flex flex-wrap items-start gap-3 px-5 sm:px-6">
        <div className="min-w-0">
          <h2 className="text-md font-semibold text-ink">Contacts</h2>
          <p className="mt-1 text-xs text-ink-muted">People at this account; each contact belongs to this account only</p>
        </div>
        <ExportButton
          title="Account contacts"
          columns={EXPORT_COLUMNS}
          rows={() => fetchAllContacts({ account_id: accountId })}
          disabled={!list.data?.total}
          size="sm"
          className="ml-auto"
        />
        <GatedButton reason={addReason} variant="outline" className="h-8" onClick={onAdd}>
          <Plus className="size-3.5" /> Add contact
        </GatedButton>
      </div>
      {list.isLoading ? (
        <LoadingState />
      ) : list.isError ? (
        <div className="px-5 sm:px-6">
          <QueryErrorState error={list.error} onRetry={() => list.refetch()} />
        </div>
      ) : !list.data?.items.length ? (
        <Empty title="No contacts yet">Add the people you deal with at this account.</Empty>
      ) : (
        <>
          <ul>
            {list.data.items.map((c) => (
              <li key={c.id} className="border-t border-line">
                <Link
                  href={`/contacts/${c.id}`}
                  className="grid min-h-16 grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-5 py-2.5 hover:bg-surface-subtle sm:px-6 md:grid-cols-[minmax(0,1.4fr)_minmax(0,.9fr)_minmax(0,1.3fr)_auto]"
                >
                  <ContactLine c={c} />
                  <span className="hidden md:block">
                    <RoleChip role={c.account_role} keyRole={isKey(c.account_role)} />
                  </span>
                  <span className="hidden truncate text-sm text-ink-body md:block">
                    {c.email ?? c.mobile ?? c.office_phone ?? "No email or phone"}
                  </span>
                  <span className="justify-self-end">
                    <ContactStatusChip status={c.status} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          {list.data.total > ACCOUNT_PAGE ? <Pager skip={skip} limit={ACCOUNT_PAGE} total={list.data.total} onPage={setSkip} /> : null}
        </>
      )}
    </section>
  );
}

const ACCOUNT_PAGE = 10;
