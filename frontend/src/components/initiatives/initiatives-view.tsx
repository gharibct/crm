"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Download, PauseCircle, Plus } from "lucide-react";

import { EmptyState } from "@/components/forms/empty-state";
import { FilterToolbar, SearchFilter, SelectFilter } from "@/components/forms/filter-toolbar";
import { Segmented } from "@/components/forms/form-primitives";
import { PaginationBar } from "@/components/forms/pagination-bar";
import { StatusBadge } from "@/components/forms/status-badge";
import { DashFilterBar } from "@/components/shared/dash-filter-bar";
import { Card, LoadingState, PageShell, QuickViews, StageBadge } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useUrlFilter, type UrlFilter } from "@/hooks/use-url-filter";
import { usePipelineDashboard } from "@/lib/api/analytics";
import { SELLING_ROLES } from "@/lib/api/auth";
import { FUNNEL_CODES, MAIN_STATUSES, periodOptions, stagesOf, useConfig, type MainStatus } from "@/lib/api/config";
import { AGEING_LABELS, STATES, exportInitiatives, initiativesHref, useInitiatives, type Initiative } from "@/lib/api/initiatives";
import { formatDayMonYear } from "@/lib/format-date";
import { REPORTING_CURRENCY, formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";
import { useRole, useSession } from "@/stores/session";
import { InitiativeFormDrawer, type InitiativePreset } from "./initiative-form-drawer";

const PAGE_SIZE = 25;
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
  const cfg = useConfig().data;
  const role = useRole();
  const userId = useSession((s) => s.user?.id);
  const banner = usePageBanner();
  const { filter, setFilter, patch } = useUrlFilter();
  const view = (filter.view as View) || "list";
  const sort = filter.sort || "-updated";

  // ?create=1&account=<id> (from an account, or a follow-on) opens the drawer pre-filled.
  const createRequested = filter.create === "1";
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const preset: InitiativePreset | undefined = createRequested
    ? { account_id: filter.account, account_name: filter.account_name, follow_on_of_id: filter.follow_on, name: filter.name }
    : undefined;
  const listFilter: UrlFilter = Object.fromEntries(
    Object.entries(filter).filter(([k]) => !["create", "account", "account_name", "follow_on", "name"].includes(k))
  );
  const closeDrawer = () => {
    setDrawerOpen(false);
    if (createRequested) setFilter(listFilter);
  };

  const [term, setTerm] = React.useState(filter.search ?? "");
  const debounced = useDebouncedValue(term, 300);
  React.useEffect(() => {
    if ((filter.search ?? "") !== debounced) patch({ search: debounced });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only react to the debounced term
  }, [debounced]);

  const resetFilters = () => {
    setTerm("");
    setFilter({ view: filter.view ?? "", sort: filter.sort ?? "" });
  };

  const filterKey = JSON.stringify(listFilter);
  const [page, setPage] = React.useState({ key: filterKey, skip: 0 });
  const skip = page.key === filterKey ? page.skip : 0;
  const list = useInitiatives(listFilter, view === "board" ? { skip: 0, limit: BOARD_LIMIT, sort: "-value" } : { skip, limit: PAGE_SIZE, sort });
  const canCreate = !!role && SELLING_ROLES.includes(role);

  const quick = [
    { value: "all", label: "All", patch: { state: "", main_status: "", owner_id: "" } },
    { value: "mine", label: "My open", patch: { state: "open", main_status: "", owner_id: userId ?? "" } },
    { value: "prospects", label: "Prospects", patch: { state: "open", main_status: "Prospect", owner_id: "" } },
    { value: "leads", label: "Leads", patch: { state: "open", main_status: "Lead", owner_id: "" } },
    { value: "opps", label: "Open opportunities", patch: { state: "active", main_status: "Opportunity", owner_id: "" } },
    { value: "hold", label: "On hold", patch: { state: "on_hold", main_status: "", owner_id: "" } },
    { value: "won", label: "Closed Won", patch: { state: "won", main_status: "", owner_id: "" } },
    { value: "lost", label: "Closed Lost", patch: { state: "lost", main_status: "", owner_id: "" } },
  ] as const;
  const activeQuick = quick.find((q) => Object.entries(q.patch).every(([k, v]) => (filter[k] ?? "") === v))?.value ?? "";

  const exportXlsx = () =>
    exportInitiatives(listFilter).then(
      () => banner.showSuccess("Export downloaded."),
      () => banner.showError("Could not export the Sales Initiatives.")
    );

  return (
    <PageShell
      crumbs={[{ label: "Sales" }, { label: "Sales Initiatives" }]}
      title="Sales Initiatives"
      subtitle="Prospects, Leads and Opportunities as one record, from first interest to closure."
      actions={
        <>
          <Button variant="outline" onClick={exportXlsx} disabled={!list.data?.total}>
            <Download className="size-4" /> Export to Excel
          </Button>
          <Button onClick={() => setDrawerOpen(true)} disabled={!canCreate} title={canCreate ? undefined : "Only sales roles create Sales Initiatives"}>
            <Plus className="size-4" /> New Sales Initiative
          </Button>
        </>
      }
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <QuickViews options={quick.map((q) => ({ value: q.value, label: q.label }))} value={activeQuick} onChange={(v) => patch({ ...quick.find((q) => q.value === v)!.patch })} />
        <Segmented<View>
          options={[{ value: "list", label: "List" }, { value: "board", label: "Kanban" }, { value: "funnel", label: "Funnel" }]}
          value={view}
          onChange={(v) => patch({ view: v === "list" ? "" : v })}
        />
      </div>

      <FilterToolbar className="mb-3" active={Object.entries(listFilter).some(([k, v]) => v && !["view", "sort"].includes(k))} onReset={resetFilters}>
        <SearchFilter aria-label="Search" placeholder="ID, name, account or owner…" value={term} onChange={(e) => setTerm(e.target.value)} />
        <SelectFilter aria-label="Main Status" value={filter.main_status ?? ""} onChange={(e) => patch({ main_status: e.target.value, sub_stage_id: "" })}>
          <option value="">Main Status [All]</option>
          {MAIN_STATUSES.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </SelectFilter>
        <SelectFilter width="xl" aria-label="Sub-Stage" value={filter.sub_stage_id ?? ""} onChange={(e) => patch({ sub_stage_id: e.target.value })}>
          <option value="">Sub-Stage [All]</option>
          {(cfg?.sub_stages ?? [])
            .filter((s) => !filter.main_status || s.main_status === filter.main_status)
            .map((s) => (
              <option key={s.id} value={s.id}>
                {filter.main_status ? s.name : `${s.main_status} · ${s.name}`}
              </option>
            ))}
        </SelectFilter>
        <SelectFilter aria-label="State" value={filter.state ?? ""} onChange={(e) => patch({ state: e.target.value })}>
          <option value="">State [All]</option>
          {STATES.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </SelectFilter>
        <SelectFilter aria-label="Funnel code" value={filter.funnel_code ?? ""} onChange={(e) => patch({ funnel_code: e.target.value })}>
          <option value="">Funnel code [All]</option>
          {FUNNEL_CODES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </SelectFilter>
        <SelectFilter width="xl" aria-label="Expected close" value={filter.expected_period ?? ""} onChange={(e) => patch({ expected_period: e.target.value })}>
          {periodOptions(cfg).map((o) => (
            <option key={o.value} value={o.value}>
              {o.value ? `Expected close: ${o.label.trim()}` : "Expected close [All]"}
            </option>
          ))}
        </SelectFilter>
      </FilterToolbar>
      <DashFilterBar filter={listFilter} onChange={(next) => setFilter({ ...next, view: filter.view ?? "" })} showPeriod={false} showReset={false} />
      <DrillChips filter={listFilter} onClear={(k) => patch({ [k]: "" })} />

      {view === "funnel" ? (
        <FunnelView filter={listFilter} />
      ) : list.isLoading ? (
        <LoadingState />
      ) : list.isError ? (
        <QueryErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data?.items.length ? (
        <EmptyState>No Sales Initiatives match these filters.</EmptyState>
      ) : view === "board" ? (
        <Board items={list.data.items} status={(filter.main_status as MainStatus) || "Opportunity"} onStatus={(m) => patch({ main_status: m })} total={list.data.total} />
      ) : (
        <>
          <div className="mb-2 flex items-center justify-between text-sm text-slate-500">
            <span>{list.data.total} Sales Initiatives</span>
            <NativeSelect aria-label="Sort" wrapperClassName="w-56" value={sort} onChange={(e) => patch({ sort: e.target.value })}>
              {SORTS.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </NativeSelect>
          </div>
          <InitiativeTable items={list.data.items} onOpen={(si) => router.push(`/initiatives/${si.id}`)} />
          <PaginationBar skip={skip} limit={PAGE_SIZE} total={list.data.total} onPageChange={(next) => setPage({ key: filterKey, skip: next })} />
        </>
      )}

      <InitiativeFormDrawer open={drawerOpen || createRequested} si={null} preset={preset} onClose={closeDrawer} onSaved={(si) => router.push(`/initiatives/${si.id}`)} />
    </PageShell>
  );
}

/** Filters that arrive from a dashboard drill-down but have no control above. */
function DrillChips({ filter, onClear }: { filter: UrlFilter; onClear: (key: string) => void }) {
  const labels: Record<string, (v: string) => string> = {
    ageing: (v) => `In stage ${AGEING_LABELS[v as keyof typeof AGEING_LABELS] ?? v}`,
    closed_period: () => "Closed in the selected period",
    no_close_date: () => "No expected close date",
    account_id: () => "One account",
    loss_reason_id: () => "One loss reason",
    lead_source_id: () => "One lead source",
  };
  const chips = Object.entries(filter).filter(([k, v]) => v && labels[k]);
  if (!chips.length) return null;
  return (
    <div className="mb-3 flex flex-wrap gap-2">
      {chips.map(([k, v]) => (
        <button key={k} type="button" onClick={() => onClear(k)} className="rounded-full border border-link bg-info-soft px-3 py-1 text-xs font-semibold text-brand">
          {labels[k](v)} ✕
        </button>
      ))}
    </div>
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

function Board({ items, status, onStatus, total }: { items: Initiative[]; status: MainStatus; onStatus: (m: MainStatus) => void; total: number }) {
  const cfg = useConfig().data;
  const columns = stagesOf(cfg, status, { includeInactive: true }).filter((s) => s.is_active || items.some((i) => i.sub_stage_id === s.id));
  return (
    <>
      <div className="mb-3 flex items-center justify-between">
        <Segmented<MainStatus> options={MAIN_STATUSES.map((m) => ({ value: m, label: m }))} value={status} onChange={onStatus} />
        {total > BOARD_LIMIT ? <span className="text-xs text-slate-500">Showing the {BOARD_LIMIT} largest of {total}; narrow the filters to see the rest.</span> : null}
      </div>
      <div className="flex gap-3 overflow-x-auto pb-3">
        {columns.map((col) => {
          const cards = items.filter((i) => i.sub_stage_id === col.id);
          return (
            <div key={col.id} className="w-64 shrink-0 rounded-xl border border-slate-200 bg-slate-100/60">
              <div className="border-b border-slate-200 px-3 py-2">
                <StageBadge name={col.name} color={col.color} />
                <div className="mt-1 text-xs text-slate-500">
                  {cards.length} · {formatMoney(cards.reduce((a, c) => a + c.estimated_value_usd, 0))}
                </div>
              </div>
              <div className="space-y-2 p-2">
                {cards.map((si) => (
                  <Link key={si.id} href={`/initiatives/${si.id}`} className={cn("block rounded-lg border border-slate-200 bg-white p-2.5 text-sm shadow-sm hover:border-slate-300", si.on_hold && "opacity-70")}>
                    <div className="font-semibold text-slate-900">{si.name}</div>
                    <div className="text-xs text-slate-500">
                      {si.code} · {si.account_name}
                    </div>
                    <div className="mt-1 flex items-center justify-between text-xs">
                      <span className="tabular-nums">{formatMoney(si.estimated_value_usd)}</span>
                      <span className="flex items-center gap-1 text-slate-500">
                        {si.on_hold ? <PauseCircle className="size-3.5 text-amber-600" /> : null}
                        {si.days_in_stage}d · {si.owner_name.split(" ")[0]}
                      </span>
                    </div>
                  </Link>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}

/** Sales Funnel view: open, active Opportunities by stage and funnel code (dashboard figures). */
function FunnelView({ filter }: { filter: UrlFilter }) {
  const data = usePipelineDashboard(filter);
  if (data.isLoading) return <LoadingState />;
  if (data.isError) return <QueryErrorState error={data.error} onRetry={() => data.refetch()} />;
  const d = data.data!;
  const max = Math.max(1, ...d.funnel.map((b) => b.value));
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card title="Opportunities by stage" subtitle={`Open, active Opportunities · ${REPORTING_CURRENCY}`} className="lg:col-span-2">
        <div className="space-y-2">
          {d.funnel.map((b) => (
            <Link key={b.key} href={initiativesHref(b.drill)} className="block rounded-lg p-1 hover:bg-slate-50">
              <div className="flex justify-between text-sm">
                <span className="font-medium text-slate-800">{b.label}</span>
                <span className="text-slate-500 tabular-nums">
                  {b.count} · {formatMoney(b.value)} · weighted {formatMoney(b.weighted)}
                </span>
              </div>
              <div className="mt-1 h-3 rounded bg-slate-100">
                <div className="h-3 rounded" style={{ width: `${(b.value / max) * 100}%`, background: b.color ?? undefined }} />
              </div>
            </Link>
          ))}
        </div>
      </Card>
      <Card title="Funnel codes" subtitle="Closed records are reported separately">
        <ul className="space-y-2 text-sm">
          {[...d.funnel_codes, ...d.closed].map((b) => (
            <li key={b.key}>
              <Link href={initiativesHref(b.drill)} className="flex justify-between rounded p-1 hover:bg-slate-50">
                <span className="font-semibold">{b.label}</span>
                <span className="text-slate-500 tabular-nums">
                  {b.count} · {formatMoney(b.value)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
