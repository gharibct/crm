"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { CalendarDays, Download, Plus } from "lucide-react";

import { EmptyState } from "@/components/forms/empty-state";
import { Segmented } from "@/components/forms/form-primitives";
import { PaginationBar } from "@/components/forms/pagination-bar";
import { KpiRow, KpiTile, LoadingState, PageShell, QuickViews, StageBadge } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { useOppFilter } from "@/hooks/use-opp-filter";
import { usePipeline } from "@/lib/api/analytics";
import { SELLING_ROLES } from "@/lib/api/auth";
import { activeDimensions, currentFy, currentQuarter, dimensionValueLabel, todayIso, useConfig } from "@/lib/api/config";
import { downloadOpportunitiesCsv, useOpportunities, type OppFilter, type Opportunity } from "@/lib/api/opportunities";
import { formatDayMonYear } from "@/lib/format-date";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";
import { useRole, useSession } from "@/stores/session";
import { OpportunityFilterBar } from "./opportunity-filter-bar";
import { OpportunityFormDrawer, type OpportunityPreset } from "./opportunity-form-drawer";
import { StageChangeDialog } from "./stage-change-dialog";

const PAGE_SIZE = 25;
// The board shows one page of this many deals; narrower filters show the rest.
const BOARD_LIMIT = 200;

const SORTS = [
  { value: "-value", label: "Value (high → low)" },
  { value: "close", label: "Close date (soonest)" },
  { value: "stage", label: "Stage" },
  { value: "-probability", label: "Probability" },
  { value: "name", label: "Name" },
  { value: "-created", label: "Newest" },
];

type QuickView = "all" | "open" | "mine" | "closing" | "won" | "lost";

export function OpportunitiesView() {
  const router = useRouter();
  const search = useSearchParams();
  const config = useConfig();
  const cfg = config.data;
  const role = useRole();
  const userId = useSession((s) => s.user?.id);
  const { filter, setFilter, extras, setExtras } = useOppFilter({}, ["view", "sort"]);
  const view = extras.view === "board" ? "board" : "table";
  const sort = extras.sort || "-value";
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const [stageChange, setStageChange] = React.useState<{ opp: Opportunity; to: string } | null>(null);
  const banner = usePageBanner();

  // ?create=1 (from lead conversion, an account or an interest) opens the form
  // pre-filled; closing it drops the params.
  const createRequested = search.get("create") === "1";
  const preset: OpportunityPreset | undefined = createRequested
    ? {
        account_id: search.get("account") ?? undefined,
        name: search.get("name") ?? undefined,
        lead_id: search.get("lead") ?? undefined,
        sales_interest_id: search.get("interest") ?? undefined,
      }
    : undefined;
  const closeDrawer = () => {
    setDrawerOpen(false);
    if (createRequested) router.replace("/opportunities");
  };

  // Paging restarts whenever the filter changes.
  const filterKey = JSON.stringify(filter);
  const [page, setPage] = React.useState({ key: filterKey, skip: 0 });
  const skip = page.key === filterKey ? page.skip : 0;
  const setSkip = (next: number) => setPage({ key: filterKey, skip: next });

  const list = useOpportunities(filter, view === "board" ? { skip: 0, limit: BOARD_LIMIT, sort: "-value" } : { skip, limit: PAGE_SIZE, sort });
  const summary = usePipeline(filter, "owner");
  const currency = cfg?.settings.base_currency ?? "INR";
  const fy = currentFy(cfg);
  const curQ = currentQuarter(cfg);

  const quick: Record<QuickView, { label: string; patch: Partial<OppFilter> }> = {
    all: { label: "All", patch: {} },
    open: { label: "Open", patch: { status: "open" } },
    mine: { label: "My open deals", patch: { status: "open", owner_id: userId } },
    closing: { label: "Closing this quarter", patch: { status: "open", period: curQ?.key } },
    won: { label: `Won ${fy?.label ?? ""}`, patch: { status: "won", period: fy?.id } },
    lost: { label: "Lost", patch: { status: "lost" } },
  };
  const activeQuick = (Object.keys(quick) as QuickView[]).find((k) => {
    const p = quick[k].patch;
    return (p.status ?? "") === (filter.status ?? "") && (p.owner_id ?? "") === (filter.owner_id ?? "") && (p.period ?? "") === (filter.period ?? "");
  });
  const applyQuick = (k: QuickView) =>
    setFilter({ ...filter, status: undefined, owner_id: undefined, period: undefined, ...quick[k].patch });

  const s = summary.data?.summary;
  const dims = activeDimensions(cfg).slice(0, 2);
  const canCreate = !!role && SELLING_ROLES.includes(role);

  const exportCsv = () =>
    downloadOpportunitiesCsv(filter).then(
      () => banner.showSuccess("Export downloaded."),
      () => banner.showError("Could not export the opportunities.")
    );

  return (
    <PageShell
      crumbs={[{ label: "Home", href: "/dashboard" }, { label: "Opportunities" }]}
      title="Opportunities"
      subtitle="Track every deal from first conversation to close."
      actions={
        <>
          <Button variant="outline" onClick={exportCsv} disabled={!list.data?.total}>
            <Download className="size-4" /> Export
          </Button>
          <Button onClick={() => setDrawerOpen(true)} disabled={!canCreate} title={canCreate ? undefined : "Only sales roles create opportunities"}>
            <Plus className="size-4" /> New opportunity
          </Button>
        </>
      }
    >
      {s ? (
        <KpiRow>
          <KpiTile tone="blue" label="Open pipeline" value={formatMoney(s.open_value, currency)} sub={`${s.open_count} open deals in this view`} onClick={() => applyQuick("open")} />
          <KpiTile tone="amber" label="Weighted pipeline" value={formatMoney(s.weighted_value, currency)} sub="Value × probability" />
          <KpiTile tone="green" label="Won bookings" value={formatMoney(s.won_value, currency)} sub={`${s.won_count} won · ${s.lost_count} lost`} onClick={() => applyQuick("won")} />
          <KpiTile tone="violet" label="Matching deals" value={list.data?.total ?? "…"} sub="With the current filters" />
        </KpiRow>
      ) : null}

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <QuickViews options={(Object.keys(quick) as QuickView[]).map((k) => ({ value: k, label: quick[k].label }))} value={activeQuick ?? ""} onChange={applyQuick} />
        <div className="flex items-center gap-2">
          {view === "table" ? (
            <NativeSelect aria-label="Sort" value={sort} onChange={(e) => setExtras({ sort: e.target.value })} wrapperClassName="w-52">
              {SORTS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </NativeSelect>
          ) : null}
          <Segmented
            options={[
              { value: "table", label: "List" },
              { value: "board", label: "Board" },
            ]}
            value={view}
            onChange={(v) => setExtras({ view: v === "board" ? "board" : "" })}
            className="h-11"
          />
        </div>
      </div>

      <OpportunityFilterBar filter={filter} onChange={setFilter} />

      {list.isError ? (
        <QueryErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : list.isPending ? (
        <LoadingState label="Loading opportunities…" />
      ) : list.data.total === 0 ? (
        <EmptyState>No opportunities match. Try a different view, clear some filters, or create a new opportunity.</EmptyState>
      ) : view === "table" ? (
        <>
          <OpportunityTable rows={list.data.items} currency={currency} dims={dims.map((d) => ({ id: d.id, name: d.name }))} labelOf={(id) => dimensionValueLabel(cfg, id)} />
          <PaginationBar skip={skip} limit={PAGE_SIZE} total={list.data.total} onPageChange={setSkip} />
        </>
      ) : (
        <>
          {list.data.total > BOARD_LIMIT ? (
            <p className="mb-3 text-xs text-amber-700">
              Showing the {BOARD_LIMIT} largest of {list.data.total} deals. Narrow the filters to see the rest on the board.
            </p>
          ) : null}
          <Board
            rows={list.data.items}
            currency={currency}
            onMove={(opp, to) => {
              if (opp.stage_type !== "open") banner.showError("Closed Won / Closed Lost opportunities cannot be reopened.");
              else if (!opp.can_edit) banner.showError("You can view this deal but not move it.");
              else setStageChange({ opp, to });
            }}
          />
        </>
      )}

      <OpportunityFormDrawer
        open={drawerOpen || createRequested}
        opp={null}
        preset={preset}
        onClose={closeDrawer}
        onSaved={(o) => router.push(`/opportunities/${o.id}`)}
      />
      <StageChangeDialog opp={stageChange?.opp ?? null} toStageId={stageChange?.to} onClose={() => setStageChange(null)} />
    </PageShell>
  );
}

function closeInfo(o: Opportunity) {
  const closed = o.stage_type !== "open";
  const date = closed ? o.closed_date : o.expected_close_date;
  return { date, overdue: !closed && !!date && date < todayIso() };
}

function OpportunityTable({
  rows,
  currency,
  dims,
  labelOf,
}: {
  rows: Opportunity[];
  currency: string;
  dims: { id: string; name: string }[];
  labelOf: (valueId: string | undefined) => string;
}) {
  const router = useRouter();
  return (
    <div className="overflow-x-auto rounded-lg border border-[#D0D9E2] bg-white">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-[#8EBBE0] bg-[#D6E9F8] text-left text-xs font-bold tracking-wide text-[#205889] uppercase">
            <th className="px-4 py-3">Opportunity</th>
            <th className="px-4 py-3">Stage</th>
            <th className="px-4 py-3 text-right">Value</th>
            <th className="px-4 py-3 text-right">Prob.</th>
            <th className="px-4 py-3">Close date</th>
            <th className="px-4 py-3">Owner</th>
            {dims.map((d) => (
              <th key={d.id} className="px-4 py-3">
                {d.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-[#E4E9EE] text-[#172033]">
          {rows.map((o) => {
            const { date, overdue } = closeInfo(o);
            return (
              <tr key={o.id} onClick={() => router.push(`/opportunities/${o.id}`)} className="cursor-pointer bg-white even:bg-[#F8FAFB] hover:bg-[#EDF3F7]">
                <td className="max-w-[320px] px-4 py-3">
                  <Link href={`/opportunities/${o.id}`} onClick={(e) => e.stopPropagation()} className="block truncate font-semibold text-slate-900 hover:text-[#1a6fc4]">
                    {o.name}
                  </Link>
                  <div className="truncate text-xs text-slate-500">
                    <span className="font-mono">{o.code}</span> · {o.account_name}
                  </div>
                </td>
                <td className="px-4 py-3">
                  <StageBadge name={o.stage_name} color={o.stage_color} />
                </td>
                <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">
                  <div className="font-semibold">{formatMoney(o.value_base, currency)}</div>
                  <div className="text-[11px] text-slate-400">
                    {o.currency !== currency ? `${o.currency} ${o.value.toLocaleString()}` : `${formatMoney(o.weighted_base, currency)} wtd`}
                  </div>
                </td>
                <td className={cn("px-4 py-3 text-right tabular-nums", o.probability_overridden && "font-semibold text-violet-700")} title={o.probability_overridden ? `Overridden: ${o.probability_justification}` : "Stage default"}>
                  {o.probability}%
                </td>
                <td className={cn("px-4 py-3 whitespace-nowrap", overdue ? "font-semibold text-red-600" : !date && "text-slate-400")}>
                  {date ? formatDayMonYear(date) : "Not set"}
                  {overdue ? " · overdue" : ""}
                </td>
                <td className="px-4 py-3 whitespace-nowrap">{o.owner_name}</td>
                {dims.map((d) => (
                  <td key={d.id} className="px-4 py-3 whitespace-nowrap text-slate-600">
                    {labelOf(o.dimensions[d.id])}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Board({ rows, currency, onMove }: { rows: Opportunity[]; currency: string; onMove: (o: Opportunity, toStage: string) => void }) {
  const config = useConfig();
  const router = useRouter();
  const [over, setOver] = React.useState<string | null>(null);
  const stages = (config.data?.stages ?? []).filter((s) => s.is_active);

  return (
    <div className="-mx-1 flex gap-4 overflow-x-auto px-1 pb-4">
      {stages.map((s) => {
        const items = rows.filter((o) => o.stage_id === s.id);
        const total = items.reduce((t, o) => t + o.value_base, 0);
        const closed = s.stage_type !== "open";
        return (
          <div
            key={s.id}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(s.id);
            }}
            onDragLeave={() => setOver(null)}
            onDrop={(e) => {
              e.preventDefault();
              setOver(null);
              const opp = rows.find((o) => o.id === e.dataTransfer.getData("text/plain"));
              if (opp && opp.stage_id !== s.id) onMove(opp, s.id);
            }}
            className={cn("flex w-[272px] shrink-0 flex-col rounded-xl transition-colors", over === s.id ? "bg-[#E8F2FC] ring-2 ring-[#8EBBE0]" : "bg-slate-100")}
          >
            <div className="px-3 pt-3 pb-2">
              <div className="flex items-center gap-2">
                <span className="size-2.5 rounded-full" style={{ background: s.color }} />
                <span className="text-sm font-semibold text-slate-800">{s.name}</span>
                <span className="rounded-full bg-white px-1.5 text-[11px] text-slate-500 ring-1 ring-slate-200">{items.length}</span>
                <span className="ml-auto text-[11px] text-slate-400">{s.probability}%</span>
              </div>
              <div className="mt-1 text-sm font-semibold text-slate-700 tabular-nums">{formatMoney(total, currency)}</div>
            </div>
            <div className="flex min-h-[140px] flex-col gap-2 px-2 pb-2">
              {items.map((o) => {
                const { date, overdue } = closeInfo(o);
                return (
                  <div
                    key={o.id}
                    role="button"
                    tabIndex={0}
                    draggable={!closed && o.can_edit}
                    onDragStart={(e) => e.dataTransfer.setData("text/plain", o.id)}
                    onClick={() => router.push(`/opportunities/${o.id}`)}
                    onKeyDown={(e) => e.key === "Enter" && router.push(`/opportunities/${o.id}`)}
                    className={cn(
                      "rounded-lg border border-slate-200 bg-white p-3 shadow-sm transition hover:border-[#8EBBE0] hover:shadow-md",
                      !closed && o.can_edit ? "cursor-grab" : "cursor-pointer"
                    )}
                  >
                    <div className="line-clamp-2 text-[13px] leading-snug font-semibold text-slate-800">{o.name}</div>
                    <div className="mt-0.5 truncate text-xs text-slate-500">{o.account_name}</div>
                    <div className="mt-2 flex items-end justify-between">
                      <div>
                        <div className="text-[15px] font-semibold text-slate-900 tabular-nums">{formatMoney(o.value_base, currency)}</div>
                        <div className={cn("mt-0.5 flex items-center gap-1 text-[11px]", overdue ? "font-semibold text-red-600" : "text-slate-500")}>
                          <CalendarDays className="size-3" /> {date ? formatDayMonYear(date) : "No close date"}
                        </div>
                      </div>
                      <span className="text-[11px] text-slate-500">{o.owner_name}</span>
                    </div>
                    {!closed ? (
                      <div className="mt-2 h-1 overflow-hidden rounded-full bg-slate-100">
                        <div className="h-full rounded-full" style={{ width: `${o.probability}%`, background: s.color }} />
                      </div>
                    ) : null}
                  </div>
                );
              })}
              {!items.length ? (
                <div className="flex flex-1 items-center justify-center rounded-lg border-2 border-dashed border-slate-200 py-8 text-xs text-slate-400">
                  {closed ? "None" : "Drop deals here"}
                </div>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}

