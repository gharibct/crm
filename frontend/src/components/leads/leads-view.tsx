"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Download, Plus } from "lucide-react";
import { toast } from "sonner";

import { FilterToolbar, SearchFilter, SegmentFilter, SelectFilter } from "@/components/forms/filter-toolbar";
import { CreateFromTextButton } from "@/components/agents/create-from-text";
import { GatedButton } from "@/components/forms/gated-button";
import { StatusBadge } from "@/components/forms/status-badge";
import { Def, Empty, Pager, Person, PillTabs, ROW, SortTh, TD, plural } from "@/components/shared/glass-kit";
import { LoadingState, PageShell } from "@/components/shared/page-shell";
import { MainStatusBadge } from "@/components/shared/stage-badges";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { useFitPageSize } from "@/hooks/use-fit-page-size";
import { useUrlFilter, type UrlFilter } from "@/hooks/use-url-filter";
import { stagesOf, useConfig } from "@/lib/api/config";
import { LEAD_STATUS_LABELS, exportLeads, useLeadSummary, useLeads, type LeadCard, type LeadStatus } from "@/lib/api/leads";
import { formatDayMon } from "@/lib/format-date";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { useCan, useSession } from "@/stores/session";

// /leads (decision 2026-11-27: Leads and Opportunities are separate modules; designed by dev from the redesign's
// tokens and kit, logged in docs/UI_REDESIGN.md). Built like the Opportunities list: filter row, then one glass card
// with status pill tabs and counts (Open / Converted / Disqualified / All), sortable headers, two-line rows and the
// redesign pager. Search, filters and sort run on the server. A visit without filters opens on Open leads.

const TABS: { key: LeadCard; label: string }[] = [
  { key: "open", label: "Open" },
  { key: "converted", label: "Converted" },
  { key: "disqualified", label: "Disqualified" },
  { key: "all", label: "All" },
];
/** Header key -> API sort (`-` = descending); each column sorts one way, as on the Opportunities list. */
const SORTS = { name: "name", stage: "-stage", value: "-value", next: "follow_up" } as const;
const DEFAULT_SORT = "-updated";
const STALE_DAYS = 30; // mirrors the backend's "more than 30 days in the stage" attention rule (wording only)

/** URL filter -> API filter: no status in the URL means Open; "all" means every status. owner_id "all" is the
 *  explicit Everyone choice (kept so the launch default, My leads, doesn't come back). */
function apiFilter(f: UrlFilter): UrlFilter {
  const status = f.status === "all" ? "" : (f.status ?? "open");
  return { ...f, status, owner_id: f.owner_id === "all" ? "" : (f.owner_id ?? "") };
}

export function LeadsView() {
  const router = useRouter();
  const me = useSession((s) => s.user?.id);
  const cfg = useConfig().data;
  const PAGE = useFitPageSize(64);
  const { filter: urlFilter, setFilter, patch } = useUrlFilter();
  // A visit without filters opens on My leads (decision 2026-12-03), as Opportunities does; a link with its own
  // filters keeps them. Decided once, on arrival; Everyone is stored as owner_id=all so the default doesn't return.
  const [plainVisit] = React.useState(() => !Object.values(urlFilter).some(Boolean));
  const filter: UrlFilter =
    plainVisit && !urlFilter.owner_id && !urlFilter.team && me ? { ...urlFilter, owner_id: me } : urlFilter;
  const api = apiFilter(filter);
  const ready = !plainVisit || !!me;
  const tab: LeadCard = (filter.status as LeadCard) || "open";
  const attentionOn = filter.attention === "true";

  // Paging belongs to one filter: changing it starts again at page one.
  const pageKey = JSON.stringify(api);
  const [paging, setPaging] = React.useState({ key: pageKey, skip: 0 });
  const skip = paging.key === pageKey ? paging.skip : 0;

  const summary = useLeadSummary(api, ready);
  const sort = filter.sort || DEFAULT_SORT;
  const list = useLeads(api, { skip, limit: PAGE, sort, enabled: ready });
  const today = new Date().toISOString().slice(0, 10);
  const th = (label: string, key?: keyof typeof SORTS, right?: boolean) =>
    key ? (
      <SortTh
        label={label}
        right={right}
        active={sort === SORTS[key]}
        dir={SORTS[key].startsWith("-") ? "desc" : "asc"}
        onSort={() => patch({ sort: SORTS[key] })}
      />
    ) : (
      <SortTh label={label} right={right} />
    );
  const canCreate = useCan("lead.create");
  const filtered = !!(filter.search || filter.team || (filter.owner_id && filter.owner_id !== "all") || filter.sub_stage_id || attentionOn);
  const who = filter.team === "mine" ? "team" : filter.owner_id && filter.owner_id === me ? "me" : "all";

  const download = () =>
    exportLeads(api).then(
      () => toast.success("Export downloaded."),
      () => toast.error("Could not export the leads."),
    );

  return (
    <PageShell
      crumbs={[{ label: "Sales" }, { label: "Leads" }]}
      title="Leads"
      subtitle="Interest being qualified. Convert a qualified lead into an opportunity; its value is indicative and never counts in the pipeline."
      actions={
        <div className="flex gap-2">
          <Button variant="outline" size="lg" onClick={download}>
            <Download className="size-4" /> Export
          </Button>
          <CreateFromTextButton />
          <GatedButton size="lg" reason={canCreate ? null : "Your role doesn't create leads."} onClick={() => router.push("/leads/new")}>
            <Plus className="size-4" /> New lead
          </GatedButton>
        </div>
      }
    >
      {/* Reset returns to the launch view: My leads. */}
      <FilterToolbar active={filtered} onReset={() => setFilter({ ...(filter.status ? { status: filter.status } : {}), owner_id: me ?? "" })}>
        <SearchFilter aria-label="Search" placeholder="ID, old SI code, name, account or owner" value={filter.search ?? ""} onChange={(e) => patch({ search: e.target.value })} />
        <SegmentFilter<"all" | "team" | "me">
          label="Whose"
          value={who}
          onChange={(v) => patch({ owner_id: v === "me" ? (me ?? "") : v === "all" ? "all" : "", team: v === "team" ? "mine" : "" })}
          options={[
            { value: "all", label: "Everyone" },
            { value: "team", label: "My team" },
            { value: "me", label: "My leads" },
          ]}
        />
        <SelectFilter width="xl" aria-label="Stage" value={filter.sub_stage_id ?? ""} onChange={(e) => patch({ sub_stage_id: e.target.value })}>
          <option value="">Stage [All]</option>
          {stagesOf(cfg, "Lead").map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </SelectFilter>
      </FilterToolbar>

      <section aria-label="Leads" className="mt-4 rounded-card border border-glass-line bg-glass-card p-5 pb-3.5 shadow-card backdrop-blur-[var(--blur-card)] sm:p-6 sm:pb-3.5">
        <div className="mb-4 flex flex-wrap items-center gap-2.5">
          <PillTabs<LeadCard>
            label="Lead status"
            value={tab}
            onChange={(k) => patch({ status: k === "open" ? "" : k })}
            tabs={TABS.map((t) => ({ ...t, count: summary.data?.cards[t.key].count }))}
          />
          {summary.data && (summary.data.attention_count || attentionOn) ? (
            <button
              type="button"
              aria-pressed={attentionOn}
              onClick={() => patch({ attention: attentionOn ? "" : "true" })}
              className={cn(
                "inline-flex h-8 items-center gap-[7px] rounded-pill border px-3 text-xs transition-colors",
                attentionOn ? "border-danger/30 bg-danger-soft text-danger" : "border-field-border bg-surface text-ink-muted hover:border-table-header-border",
              )}
            >
              <b className="font-semibold text-danger">{summary.data.attention_count.toLocaleString()}</b>
              <Def tip="Open leads with no next step, more than 30 days in the stage, or open more than 90 days.">need attention</Def>
            </button>
          ) : null}
          <span className="flex-1" />
          {list.data ? (
            <span className="text-sm text-ink-muted tabular-nums">
              {plural(list.data.total, "lead")}
              {summary.data ? ` · ${formatMoney(summary.data.total.value_usd)} indicative` : ""}
            </span>
          ) : null}
          <Button variant="outline" size="sm" onClick={download} disabled={!list.data?.total}>
            <Download className="size-4" /> Export to Excel
          </Button>
        </div>

        {list.isLoading ? (
          <LoadingState />
        ) : list.isError ? (
          <QueryErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : !list.data?.items.length ? (
          filtered || tab !== "open" ? (
            <Empty title="No leads match">
              <button type="button" onClick={() => setFilter({})} className="font-medium text-link hover:underline">
                Clear filters
              </button>
            </Empty>
          ) : (
            <Empty title="No open leads yet">Create one with New lead.</Empty>
          )
        ) : (
          <div className="-mx-5 sm:-mx-6">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[960px] table-fixed border-collapse text-sm">
                <colgroup>
                  <col className="w-[28%]" />
                  <col className="w-[22%]" />
                  <col className="w-[17%]" />
                  <col className="w-[12%]" />
                  <col className="w-[21%]" />
                </colgroup>
                <thead>
                  <tr>
                    {th("Lead", "name")}
                    {th("Stage", "stage")}
                    {th("Owner / manager")}
                    {th("Indicative value", "value", true)}
                    {th("Next step", "next")}
                  </tr>
                </thead>
                <tbody>
                  {list.data.items.map((x) => {
                    const open = () => router.push(`/leads/${x.id}`);
                    const late = x.status === "open" && !!x.next_follow_up_date && x.next_follow_up_date < today;
                    return (
                      <tr key={x.id} tabIndex={0} onClick={open} onKeyDown={(e) => e.key === "Enter" && open()} className={ROW}>
                        <td className={cn(TD, "h-16 py-2.5")}>
                          <Link href={`/leads/${x.id}`} className="block truncate font-medium text-ink hover:underline" title={x.name} onClick={(e) => e.stopPropagation()}>
                            {x.name}
                          </Link>
                          <div className="mt-0.5 truncate text-xs text-ink-muted">
                            {x.code} · {x.account_name}
                          </div>
                        </td>
                        <td className={cn(TD, "h-16 py-2.5")}>
                          <div className="flex min-w-0 items-center gap-[7px]">
                            {x.status === "open" ? (
                              <>
                                <MainStatusBadge status="Lead" />
                                <span className="truncate text-ink-body">{x.sub_stage_name}</span>
                              </>
                            ) : (
                              <StatusBadge value={LEAD_STATUS_LABELS[x.status as LeadStatus]} />
                            )}
                          </div>
                          <div className={cn("mt-1 truncate text-xs tabular-nums", x.status === "open" && x.days_in_stage > STALE_DAYS ? "font-medium text-danger" : "text-ink-muted")}>
                            {x.status === "open"
                              ? `${plural(x.days_in_stage, "day")} in stage`
                              : x.status === "converted"
                                ? `→ ${x.converted_opportunity_code}`
                                : x.disposition}
                          </div>
                        </td>
                        <td className={cn(TD, "h-16 py-2.5")}>
                          <Person name={x.owner_name} sub={x.manager_name || "No reporting manager"} />
                        </td>
                        <td className={cn(TD, "h-16 py-2.5 text-right tabular-nums")}>
                          {x.indicative_value_usd ? <span className="font-semibold text-ink">{formatMoney(x.indicative_value_usd)}</span> : <span className="text-ink-muted">—</span>}
                        </td>
                        <td className={cn(TD, "h-16 py-2.5")}>
                          {x.status !== "open" ? (
                            <span className="text-ink-muted">—</span>
                          ) : x.next_step ? (
                            <>
                              <div className="truncate text-ink-body" title={x.next_step}>
                                {x.next_step}
                              </div>
                              {x.next_follow_up_date ? (
                                <div className={cn("mt-0.5 truncate text-xs", late ? "text-danger" : "text-ink-muted")}>
                                  {late ? "Overdue" : "Follow-up"} {formatDayMon(x.next_follow_up_date)}
                                </div>
                              ) : null}
                            </>
                          ) : (
                            <span className="text-danger">No next step</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pager skip={skip} limit={PAGE} total={list.data.total} onPage={(next) => setPaging({ key: pageKey, skip: next })} />
          </div>
        )}
      </section>
    </PageShell>
  );
}
