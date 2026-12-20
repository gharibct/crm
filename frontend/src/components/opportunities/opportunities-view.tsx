"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Download, Plus } from "lucide-react";

import { SegmentFilter } from "@/components/forms/filter-toolbar";
import { CreateFromTextButton } from "@/components/agents/create-from-text";
import { GatedButton } from "@/components/forms/gated-button";
import { StatusBadge } from "@/components/forms/status-badge";
import { Def, Empty, Pager, ZoneHead } from "@/components/shared/glass-kit";
import { LoadingState, StageBadge } from "@/components/shared/page-shell";
import { DashboardHeader } from "@/components/shared/page-header";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { useUrlFilter, type UrlFilter } from "@/hooks/use-url-filter";
import { currentFy, useConfig } from "@/lib/api/config";
import { exportOpportunities, useOpportunitySummary, useOpportunities, type Opportunity } from "@/lib/api/opportunities";
import { formatDayMonYear } from "@/lib/format-date";
import { REPORTING_CURRENCY, formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";
import { useCan, useSession } from "@/stores/session";
import { OpportunityBoard } from "./opportunity-board";
import { OpportunityFunnelView } from "./opportunity-funnel";
import { OpportunityListToolbar, LifecycleCards } from "./opportunity-list-controls";
import { LIFECYCLE, activeCard, apiFilter, hasFilters } from "./opportunity-list-model";
import { OpportunityListTable } from "./opportunity-list-table";

const BOARD_LIMIT = 200;
const PER_PAGE = 10;
const DEFAULT_SORT = "-value";
type View = "list" | "board" | "funnel";

const NOUN: Record<string, string> = {
  open: "open opportunities",
  prospect: "prospects",
  lead: "leads",
  opportunity: "open opportunities",
  won: "closed won",
  lost: "closed lost",
  all: "opportunities",
};

const ZONE_SCOPE: Record<View, string> = {
  list: "One row per opportunity · select a row to open it",
  board: "Grouped by main status and funnel code",
  funnel: "How far opportunities get · the status tiles above do not apply here",
};

/** Opportunities list (UX blue-glass redesign, opportunities.html): header with Export and New, the filter row,
 *  zone 1 Lifecycle (status tiles that filter the list), zone 2 Opportunities (list, kanban or funnel in one card). */
export function OpportunitiesView() {
  const router = useRouter();
  const userId = useSession((s) => s.user?.id);
  const banner = usePageBanner();
  const { filter, setFilter, patch } = useUrlFilter();
  const view = (filter.view as View) || "list";
  const sort = filter.sort || DEFAULT_SORT;

  // New Opportunity is a full page (/opportunities/new). Old ?create=1 links (account,
  // follow-on, name presets) are forwarded there with the same parameters.
  const createRequested = filter.create === "1";
  React.useEffect(() => {
    if (!createRequested) return;
    const p = new URLSearchParams();
    for (const k of ["account", "account_name", "follow_on", "follow_on_code", "name"]) if (filter[k]) p.set(k, filter[k]);
    router.replace(`/opportunities/new${p.size ? `?${p.toString()}` : ""}`);
  }, [createRequested, filter, router]);
  const urlFilter: UrlFilter = Object.fromEntries(
    Object.entries(filter).filter(([k]) => !["create", "account", "account_name", "follow_on", "follow_on_code", "name"].includes(k)),
  );

  // A visit without filters opens on "All open" closing in the current financial year (decision 2026-11-24);
  // a drill-down link keeps exactly its own filters. Decided once, on arrival, so later filter changes don't flip
  // it; "Any date" is stored as "any" so the FY doesn't come back.
  const [plainVisit] = React.useState(() => !hasFilters(urlFilter));
  const defaultState = plainVisit ? "open" : "any";
  const config = useConfig();
  const fyId = currentFy(config.data)?.id;
  // On a plain visit, wait for the financial years (and the signed-in user) so the list isn't fetched once without
  // the defaults and again with them.
  const ready = !plainVisit || (!config.isLoading && !!userId);
  // A plain visit also opens on My opportunities (decision 2026-12-03); Everyone is stored as "all" so it sticks.
  const mineByDefault = plainVisit && !urlFilter.owner_id && !urlFilter.team && !!userId;
  const shown: UrlFilter = {
    ...urlFilter,
    ...(plainVisit && !urlFilter.expected_period && fyId ? { expected_period: fyId } : {}),
    ...(mineByDefault ? { owner_id: userId } : {}),
  };
  const api = apiFilter(shown, defaultState);
  const card = activeCard(api);

  const filterKey = JSON.stringify(api);
  const [page, setPage] = React.useState({ key: filterKey, skip: 0 });
  const skip = page.key === filterKey ? page.skip : 0;
  const list = useOpportunities(api, view === "board" ? { skip: 0, limit: BOARD_LIMIT, sort: "-value", enabled: ready } : { skip, limit: PER_PAGE, sort, enabled: ready });
  const summary = useOpportunitySummary(api, ready);
  const canCreate = useCan("opportunity.create");
  const attentionOn = filter.attention === "true";

  // Reset always returns to the launch view: my open opportunities closing in the current financial year.
  const resetFilters = () =>
    setFilter({ view: filter.view ?? "", state: "open", expected_period: fyId ?? "", owner_id: userId ?? "" });
  const exportXlsx = () =>
    exportOpportunities(api).then(
      () => banner.showSuccess("Export downloaded."),
      () => banner.showError("Could not export the Opportunities."),
    );
  const noun = card ? NOUN[card] : "opportunities";
  const total = summary.data?.total;

  return (
    <main className="min-w-0 flex-1 px-4 pb-10 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-[1400px]">
        <DashboardHeader
          eyebrow="Sales opportunities"
          meta={`Prospects, leads and opportunities as one record, from first interest to closure · ${REPORTING_CURRENCY}`}
          actions={
            <>
              <Button variant="outline" onClick={exportXlsx} disabled={!list.data?.total}>
                <Download className="size-4" /> Export to Excel
              </Button>
              <CreateFromTextButton />
              <GatedButton reason={canCreate ? null : "Your role doesn't create Opportunities."} onClick={() => router.push("/opportunities/new")}>
                <Plus className="size-4" /> New opportunity
              </GatedButton>
            </>
          }
        />

        <OpportunityListToolbar
          filter={shown}
          api={api}
          me={userId}
          patch={patch}
          setFilter={(next) => setFilter({ ...next, view: filter.view ?? "" })}
          onReset={resetFilters}
        />

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <ZoneHead title="Lifecycle" scope="Open → on hold → closed · select a status to filter the list" />
          <LifecycleCards summary={summary} active={card} onPick={(c) => patch({ state: c.state, sub_stage_id: "" })} />

          <ZoneHead title="Opportunities" scope={ZONE_SCOPE[view]} />
          <section
            aria-label={card ? LIFECYCLE.find((c) => c.key === card)?.label : "Opportunities"}
            className="col-span-full flex min-w-0 flex-col rounded-card border border-glass-line bg-glass-card p-5 pb-4 shadow-card backdrop-blur-[var(--blur-card)] sm:p-6 sm:pb-4"
          >
            <div className="mb-3.5 flex flex-wrap items-center gap-3">
              <span className="text-sm text-ink-muted tabular-nums [&_b]:font-semibold [&_b]:text-ink">
                {total ? (
                  <>
                    <b>{total.count}</b> {noun} · <b>{formatMoney(total.value_usd)}</b> total value · <b>{formatMoney(total.weighted_usd)}</b> weighted
                  </>
                ) : (
                  "Counting…"
                )}
              </span>
              {summary.data && (summary.data.attention_count || attentionOn) ? (
                <button
                  type="button"
                  aria-pressed={attentionOn}
                  onClick={() => patch({ attention: attentionOn ? "" : "true" })}
                  title="No next step, close date passed, more than 30 days in the stage, or open more than 90 days."
                  className={cn(
                    "inline-flex h-8 items-center gap-[7px] rounded-pill border px-3 text-xs transition-colors",
                    attentionOn ? "border-danger/30 bg-danger-soft text-danger" : "border-field-border bg-surface text-ink-muted hover:border-table-header-border",
                  )}
                >
                  <b className="font-semibold text-danger">{summary.data.attention_count}</b>
                  <Def tip="No next step, close date passed, more than 30 days in the stage, or open more than 90 days.">need attention</Def>
                </button>
              ) : null}
              <span className="flex-1" />
              <Button variant="outline" size="sm" onClick={exportXlsx} disabled={!list.data?.total}>
                <Download className="size-4" /> Export to Excel
              </Button>
              <SegmentFilter<View>
                label="View"
                value={view}
                onChange={(v) => patch({ view: v === "list" ? "" : v })}
                options={[
                  { value: "list", label: "List" },
                  { value: "board", label: "Kanban" },
                  { value: "funnel", label: "Funnel" },
                ]}
              />
            </div>

            {view === "funnel" ? (
              <OpportunityFunnelView api={api} />
            ) : !ready || list.isLoading ? (
              <LoadingState />
            ) : list.isError ? (
              <QueryErrorState error={list.error} onRetry={() => list.refetch()} />
            ) : !list.data?.items.length ? (
              <Empty title="No opportunities match">
                {filter.owner_id && filter.owner_id === userId ? "You have nothing in this status. " : ""}
                <button type="button" onClick={resetFilters} className="font-medium text-link hover:underline">
                  Clear filters
                </button>
              </Empty>
            ) : view === "board" ? (
              <OpportunityBoard
                items={list.data.items}
                total={list.data.total}
                api={api}
                grouping={filter.group === "sub" ? "sub" : "group"}
                onGrouping={(g) => patch({ group: g === "sub" ? "sub" : "" })}
              />
            ) : (
              <div className="-mx-5 sm:-mx-6">
                <OpportunityListTable items={list.data.items} sort={sort} onSort={(s) => patch({ sort: s === DEFAULT_SORT ? "" : s })} />
                <Pager skip={skip} limit={PER_PAGE} total={list.data.total} onPage={(next) => setPage({ key: filterKey, skip: next })} />
              </div>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}

/** Compact opportunity table used inside other screens (account and contact pages). */
export function OpportunityTable({ items, onOpen, compact = false }: { items: Opportunity[]; onOpen: (si: Opportunity) => void; compact?: boolean }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-table-border bg-surface">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left">
            <th className="px-3 py-3">ID</th>
            <th className="px-3 py-3">Name</th>
            {!compact ? <th className="px-3 py-3">Account</th> : null}
            <th className="px-3 py-3">Status · Sub-Stage</th>
            <th className="px-3 py-3">Owner / Team</th>
            <th className="px-3 py-3 text-right">Value ({REPORTING_CURRENCY})</th>
            <th className="px-3 py-3 text-right">Prob.</th>
            <th className="px-3 py-3">Expected close</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-table-divider">
          {items.map((si) => (
            <tr key={si.id} className="cursor-pointer hover:bg-surface-subtle" onClick={() => onOpen(si)}>
              <td className="px-3 py-2.5 font-mono text-xs whitespace-nowrap text-ink-body">{si.code}</td>
              <td className="px-3 py-2.5">
                <Link href={`/opportunities/${si.id}`} className="font-semibold text-ink hover:underline" onClick={(e) => e.stopPropagation()}>
                  {si.name}
                </Link>
                <div className="mt-0.5 flex flex-wrap gap-1">
                  {si.on_hold ? <StatusBadge value="On Hold" /> : null}
                  {si.funnel_code && !si.on_hold ? <span className="rounded bg-line-soft px-1.5 text-2xs font-bold text-ink-body">{si.funnel_code}</span> : null}
                </div>
              </td>
              {!compact ? <td className="px-3 py-2.5 text-ink-body">{si.account_name}</td> : null}
              <td className="px-3 py-2.5">
                <div className="flex flex-col gap-1">
                  <StageBadge name={si.sub_stage_name} color={si.stage_color} />
                </div>
              </td>
              <td className="px-3 py-2.5 text-ink-body">
                {si.owner_name}
                <div className="text-xs text-ink-muted">{si.manager_name || "No reporting manager"}</div>
              </td>
              <td className="px-3 py-2.5 text-right tabular-nums">
                {formatMoney(si.estimated_value_usd)}
                {si.currency !== REPORTING_CURRENCY ? <div className="text-xs text-ink-muted">{formatMoney(si.estimated_value, si.currency)}</div> : null}
              </td>
              <td className="px-3 py-2.5 text-right tabular-nums">{si.probability}%</td>
              <td className="px-3 py-2.5 whitespace-nowrap text-ink-body">
                {si.actual_close_date ? `Closed ${formatDayMonYear(si.actual_close_date)}` : si.expected_close_date ? formatDayMonYear(si.expected_close_date) : "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
