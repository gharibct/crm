"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, Download, Plus } from "lucide-react";

import { EmptyState } from "@/components/forms/empty-state";
import { Segmented } from "@/components/forms/form-primitives";
import { GatedButton } from "@/components/forms/gated-button";
import { PaginationBar } from "@/components/forms/pagination-bar";
import { StatusBadge } from "@/components/forms/status-badge";
import { LoadingState, PageShell, StageBadge } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { useFitPageSize } from "@/hooks/use-fit-page-size";
import { useUrlFilter, type UrlFilter } from "@/hooks/use-url-filter";
import { SELLING_ROLES } from "@/lib/api/auth";
import { exportInitiatives, useInitiativeSummary, useInitiatives, type Initiative } from "@/lib/api/initiatives";
import { formatDayMonYear } from "@/lib/format-date";
import { REPORTING_CURRENCY, formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";
import { useRole, useSession } from "@/stores/session";
import { InitiativeBoard } from "./initiative-board";
import { InitiativeFunnelView } from "./initiative-funnel";
import { InitiativeListToolbar, LifecycleCards } from "./initiative-list-controls";
import { activeCard, apiFilter, hasFilters } from "./initiative-list-model";
import { InitiativeListTable } from "./initiative-list-table";

const BOARD_LIMIT = 200;
const SORTS = [
  { value: "-updated", label: "Recently updated" },
  { value: "-value", label: "Value (high → low)" },
  { value: "expected_close", label: "Expected close (soonest)" },
  { value: "stage", label: "Stage" },
  { value: "stage_since", label: "Longest in stage" },
  { value: "name", label: "Name" },
];
type View = "list" | "board" | "funnel";

export function InitiativesView() {
  const router = useRouter();
  const role = useRole();
  const userId = useSession((s) => s.user?.id);
  const banner = usePageBanner();
  const { filter, setFilter, patch } = useUrlFilter();
  const PAGE_SIZE = useFitPageSize(72);
  const view = (filter.view as View) || "list";
  const sort = filter.sort || "-updated";

  // New Sales Initiative is a full page (/initiatives/new). Old ?create=1 links (account,
  // follow-on, name presets) are forwarded there with the same parameters.
  const createRequested = filter.create === "1";
  React.useEffect(() => {
    if (!createRequested) return;
    const p = new URLSearchParams();
    for (const k of ["account", "account_name", "follow_on", "name"]) if (filter[k]) p.set(k, filter[k]);
    router.replace(`/initiatives/new${p.size ? `?${p.toString()}` : ""}`);
  }, [createRequested, filter, router]);
  const urlFilter: UrlFilter = Object.fromEntries(
    Object.entries(filter).filter(([k]) => !["create", "account", "account_name", "follow_on", "name"].includes(k))
  );

  // A visit without filters opens on "All open"; a drill-down link without a state keeps
  // every state. Decided once, on arrival, so later filter changes don't flip the card.
  const [defaultState] = React.useState<"open" | "any">(() => (hasFilters(urlFilter) ? "any" : "open"));
  const api = apiFilter(urlFilter, defaultState);
  const card = activeCard(api);

  const filterKey = JSON.stringify(api);
  const [page, setPage] = React.useState({ key: filterKey, skip: 0 });
  const skip = page.key === filterKey ? page.skip : 0;
  const list = useInitiatives(api, view === "board" ? { skip: 0, limit: BOARD_LIMIT, sort: "-value" } : { skip, limit: PAGE_SIZE, sort });
  const summary = useInitiativeSummary(api);
  const canCreate = !!role && SELLING_ROLES.includes(role);
  const attentionOn = filter.attention === "true";

  // Reset always returns to the default card, "All open".
  const resetFilters = () => setFilter({ view: filter.view ?? "", state: "open" });
  const exportXlsx = () =>
    exportInitiatives(api).then(
      () => banner.showSuccess("Export downloaded."),
      () => banner.showError("Could not export the Sales Initiatives.")
    );

  return (
    <PageShell
      crumbs={[{ label: "Sales" }, { label: "Sales Initiatives" }]}
      title="Sales Initiatives"
      subtitle="Prospects, leads and opportunities as one record, from first interest to closure."
      actions={
        <>
          <Button variant="outline" onClick={exportXlsx} disabled={!list.data?.total}>
            <Download className="size-4" /> Export to Excel
          </Button>
          <GatedButton reason={canCreate ? null : "Only sales roles create Sales Initiatives."} onClick={() => router.push("/initiatives/new")}>
            <Plus className="size-4" /> New Sales Initiative
          </GatedButton>
        </>
      }
    >
      <LifecycleCards summary={summary} active={card} onPick={(c) => patch({ state: c.state, main_status: c.status, sub_stage_id: "" })} />

      <InitiativeListToolbar filter={urlFilter} api={api} me={userId} patch={patch} setFilter={(next) => setFilter({ ...next, view: filter.view ?? "" })} onReset={resetFilters} />

      {/* Totals of exactly the filtered list (server-side), the attention toggle, sort and view. */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 text-sm text-ink-body tabular-nums">
          {summary.data ? (
            <span>
              <b className="text-ink">{summary.data.total.count}</b> initiative{summary.data.total.count === 1 ? "" : "s"} · <b className="text-ink">{formatMoney(summary.data.total.value_usd)}</b> total value ·{" "}
              <span className="font-semibold text-brand">{formatMoney(summary.data.total.weighted_usd)}</span> weighted
            </span>
          ) : (
            <span className="text-ink-muted">Counting…</span>
          )}
          <button
            type="button"
            aria-pressed={attentionOn}
            onClick={() => patch({ attention: attentionOn ? "" : "true" })}
            className={cn(
              "inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[13px] font-semibold",
              attentionOn ? "border-danger bg-danger text-white" : "border-warning-border bg-warning-wash text-attention-fg hover:border-warning-strong"
            )}
            title="Open, not on hold, and the expected close date has passed or more than 30 days in the stage"
          >
            <AlertTriangle className="size-3.5" aria-hidden />
            Need attention{summary.data ? ` (${summary.data.attention_count})` : ""}
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {view === "list" ? (
            <NativeSelect aria-label="Sort" wrapperClassName="w-56" className="h-9 text-sm" value={sort} onChange={(e) => patch({ sort: e.target.value })}>
              {SORTS.map((s) => (
                <option key={s.value} value={s.value}>
                  Sort: {s.label}
                </option>
              ))}
            </NativeSelect>
          ) : null}
          <Segmented<View>
            options={[{ value: "list", label: "List" }, { value: "board", label: "Kanban" }, { value: "funnel", label: "Funnel" }]}
            value={view}
            onChange={(v) => patch({ view: v === "list" ? "" : v })}
          />
        </div>
      </div>

      {view === "funnel" ? (
        <InitiativeFunnelView api={api} />
      ) : list.isLoading ? (
        <LoadingState />
      ) : list.isError ? (
        <QueryErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data?.items.length ? (
        <EmptyState>
          No Sales Initiatives match these filters.{" "}
          <button type="button" onClick={resetFilters} className="font-semibold text-link hover:underline">
            Clear filters
          </button>
        </EmptyState>
      ) : view === "board" ? (
        <InitiativeBoard
          items={list.data.items}
          total={list.data.total}
          api={api}
          grouping={filter.group === "sub" ? "sub" : "group"}
          onGrouping={(g) => patch({ group: g === "sub" ? "sub" : "" })}
        />
      ) : (
        <section aria-label="Initiatives" className="overflow-hidden rounded-xl border border-line bg-surface">
          <InitiativeListTable items={list.data.items} />
          <div className="border-t border-line-soft px-4 py-1">
            <PaginationBar skip={skip} limit={PAGE_SIZE} total={list.data.total} onPageChange={(next) => setPage({ key: filterKey, skip: next })} />
          </div>
        </section>
      )}
    </PageShell>
  );
}

export function InitiativeTable({ items, onOpen, compact = false }: { items: Initiative[]; onOpen: (si: Initiative) => void; compact?: boolean }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-table-border bg-white">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-table-head-border bg-table-head-bg text-left text-xs font-bold tracking-wide text-table-head-fg uppercase">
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
            <tr key={si.id} className="cursor-pointer hover:bg-slate-50" onClick={() => onOpen(si)}>
              <td className="px-3 py-2.5 font-mono text-xs whitespace-nowrap text-slate-600">{si.code}</td>
              <td className="px-3 py-2.5">
                <Link href={`/initiatives/${si.id}`} className="font-semibold text-slate-900 hover:underline" onClick={(e) => e.stopPropagation()}>
                  {si.name}
                </Link>
                <div className="mt-0.5 flex flex-wrap gap-1">
                  {si.on_hold ? <StatusBadge value="On Hold" /> : null}
                  {si.disposition ? <StatusBadge value={si.disposition} /> : null}
                  {si.funnel_code ? <span className="rounded bg-slate-100 px-1.5 text-[11px] font-bold text-slate-600">{si.funnel_code}</span> : null}
                </div>
              </td>
              {!compact ? <td className="px-3 py-2.5 text-slate-700">{si.account_name}</td> : null}
              <td className="px-3 py-2.5">
                <div className="flex flex-col gap-1">
                  <StatusBadge value={si.main_status} />
                  <StageBadge name={si.sub_stage_name} color={si.stage_color} />
                </div>
              </td>
              <td className="px-3 py-2.5 text-slate-700">
                {si.owner_name}
                <div className="text-xs text-slate-500">{si.sales_team_name || "No team"}</div>
              </td>
              <td className="px-3 py-2.5 text-right tabular-nums">
                {formatMoney(si.estimated_value_usd)}
                {si.currency !== REPORTING_CURRENCY ? <div className="text-xs text-slate-500">{formatMoney(si.estimated_value, si.currency)}</div> : null}
              </td>
              <td className="px-3 py-2.5 text-right tabular-nums">{si.probability}%</td>
              <td className="px-3 py-2.5 whitespace-nowrap text-slate-700">
                {si.actual_close_date ? `Closed ${formatDayMonYear(si.actual_close_date)}` : si.expected_close_date ? formatDayMonYear(si.expected_close_date) : "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
