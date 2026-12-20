"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";

import { CreateFromTextButton } from "@/components/agents/create-from-text";
import { ExportButton, GRID_EXPORT_BAR_PX, GridExportBar } from "@/components/forms/export-button";
import { GatedButton } from "@/components/forms/gated-button";
import { Empty, Pager } from "@/components/shared/glass-kit";
import { LoadingState } from "@/components/shared/page-shell";
import { DashboardHeader } from "@/components/shared/page-header";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { useFitPageSizeBelow } from "@/hooks/use-fit-page-size";
import { useUrlFilter } from "@/hooks/use-url-filter";
import { fetchAllAccounts, useAccountSummary, useAccounts, type Account, type AccountSort } from "@/lib/api/accounts";
import type { ExportColumn } from "@/lib/export";
import { useCan } from "@/stores/session";
import { AccountGroupCards, GROUP_FILTERS, activeGroup } from "./account-group-cards";
import { ACCOUNT_LIST_DEFAULTS, AccountListFilters, accountQuery } from "./account-list-filters";
import { AccountsTable } from "./accounts-table";

const EXPORT_COLUMNS: ExportColumn<Account>[] = [
  { header: "ID", value: (a) => a.code },
  { header: "Account", value: (a) => a.name },
  { header: "Account type", value: (a) => a.account_type },
  { header: "Vertical", value: (a) => a.vertical_name },
  { header: "Geography", value: (a) => a.geography_name },
  { header: "Region", value: (a) => a.region_name },
  { header: "Strategic", value: (a) => (a.is_strategic ? "Yes" : "No") },
  { header: "Lifecycle", value: (a) => a.lifecycle_status },
  { header: "Account status", value: (a) => a.account_status },
  { header: "Engagement", value: (a) => a.engagement_status },
  { header: "Owner", value: (a) => a.owner_name },
  { header: "Open pipeline (USD)", value: (a) => a.open_pipeline, money: true },
  { header: "Open opportunities", value: (a) => a.open_opportunity_count },
  { header: "Customer value (USD)", value: (a) => a.customer_value, money: true },
  { header: "Last interaction", value: (a) => a.last_interaction_date },
];

// The page must fit the window without scrolling, so the row count follows the space left under the tiles.
// Rows are 64px (h-16) + a 1px rule; a row with "need attention" tags is taller, so a page full of those can
// still scroll a little.
const ROW_HEIGHT = 65;
// Under the first row's top, besides rows: header row (~41), pager (~52), card bottom padding (16), page bottom
// padding (40) and a small margin.
const BELOW_ROWS = 160 + GRID_EXPORT_BAR_PX;

/** /accounts (UX blue-glass redesign, accounts.html): header with New account, the filter row, the five
 *  scope tiles, then one glass card with the table and pager. */
export function AccountsView() {
  const router = useRouter();
  // The list opens on Lifecycle All / Status All / Engagement Active (ACCOUNT_LIST_DEFAULTS); "all" is the explicit [All] choice and is not sent to the API.
  const { filter, setFilter, patch } = useUrlFilter(ACCOUNT_LIST_DEFAULTS);
  const query = accountQuery(filter);
  const gridRef = React.useRef<HTMLElement>(null);
  const perPage = useFitPageSizeBelow(gridRef, ROW_HEIGHT, { below: BELOW_ROWS });
  const [rawSkip, setSkip] = React.useState(0);
  // Keep the offset on a page boundary when the window (so the page size) changes.
  const skip = Math.floor(rawSkip / perPage) * perPage;
  const list = useAccounts(query, skip, perPage);
  const summary = useAccountSummary(query);
  const canSell = useCan("account.create");

  const change = (p: Record<string, string>) => {
    setSkip(0);
    patch(p);
  };
  const reset = () => {
    setSkip(0);
    setFilter({});
  };
  const sort = (filter.sort || "name") as AccountSort;
  const dir: "asc" | "desc" = filter.dir === "desc" ? "desc" : "asc";
  const newOpportunity = (a: Account) =>
    router.push(`/opportunities/new?account=${a.id}&account_name=${encodeURIComponent(a.name)}&from=accounts`);
  const filtered =
    Object.keys(ACCOUNT_LIST_DEFAULTS).some((k) => filter[k] !== ACCOUNT_LIST_DEFAULTS[k]) ||
    ["search", "owner_id", "geography_id", "region_id", "is_strategic"].some((k) => Boolean(filter[k]));

  return (
    <main className="min-w-0 flex-1 px-4 pb-10 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-[1400px]">
        <DashboardHeader
          eyebrow="Accounts"
          meta="Prospective and existing customer organisations"
          actions={
            <>
              <ExportButton title="Accounts" columns={EXPORT_COLUMNS} rows={() => fetchAllAccounts(query)} disabled={!list.data?.total} />
              <CreateFromTextButton />
              <GatedButton reason={canSell ? null : "Your role doesn't create accounts"} onClick={() => router.push("/accounts/new")}>
                <Plus className="size-4" /> New account
              </GatedButton>
            </>
          }
        />

        <AccountListFilters filter={filter} onChange={change} onReset={reset} />

        {summary.isError ? (
          <QueryErrorState error={summary.error} onRetry={() => summary.refetch()} />
        ) : (
          <AccountGroupCards cards={summary.data?.cards} value={activeGroup(filter)} onChange={(g) => change(GROUP_FILTERS[g])} />
        )}

        <section
          ref={gridRef}
          aria-label="Accounts"
          className="mt-4 flex min-w-0 flex-col rounded-card border border-glass-line bg-glass-card pb-4 shadow-card backdrop-blur-[var(--blur-card)]"
        >
          {list.isLoading ? (
            <LoadingState />
          ) : list.isError ? (
            <div className="p-5">
              <QueryErrorState error={list.error} onRetry={() => list.refetch()} />
            </div>
          ) : !list.data?.items.length ? (
            <Empty title="No accounts here">
              Nothing matches these filters.
              {filtered ? (
                <>
                  <br />
                  <button type="button" onClick={reset} className="font-medium text-link hover:underline">
                    Clear filters
                  </button>
                </>
              ) : null}
            </Empty>
          ) : (
            <>
              <GridExportBar title="Accounts" columns={EXPORT_COLUMNS} rows={() => fetchAllAccounts(query)} />
              <AccountsTable
                accounts={list.data.items}
                sort={sort}
                dir={dir}
                onSort={(s, d) => change({ sort: s === "name" ? "" : s, dir: d === "asc" ? "" : d })}
                canSell={canSell}
                onEdit={(a) => router.push(`/accounts/${a.id}/edit`)}
                onNewOpportunity={newOpportunity}
              />
              <Pager skip={skip} limit={perPage} total={list.data.total} onPage={setSkip} />
            </>
          )}
        </section>
      </div>
    </main>
  );
}
