"use client";

import * as React from "react";

import { Chips, KpiStrip } from "@/components/analysis/insight-parts";
import { ChooseFiltersDialog } from "@/components/analysis/choose-filters-dialog";
import { FilterPanel } from "@/components/analysis/filter-panel";
import { SavedViewsMenu } from "@/components/analysis/saved-views-menu";
import { SummaryTable } from "@/components/analysis/summary-table";
import { DashboardHeader } from "@/components/shared/page-header";
import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { useUrlFilter } from "@/hooks/use-url-filter";
import { selectedOf, withSelection, type SummaryRow } from "@/lib/api/analysis";
import { BREAKDOWN_GROUPS, leadViewHooks, useLeadFacetSearch, useLeadSummary, type LeadSummary } from "@/lib/api/lead-insights";
import { LEAD_OPTIONAL_GROUPS, leadLayoutKey, useAnalysisLayout, visibleGroups } from "@/stores/analysis-layout";
import { useSession } from "@/stores/session";
import { LeadRecordsGrid } from "./lead-records-grid";

const formatCount = (n: number) => n.toLocaleString();

/** Lead Insights (decision 2026-12-11; designed by dev from the Sales Insights kit, docs/UI_REDESIGN.md): for every
 *  role, over their own visibility. The figure is always the number of leads by created date: narrow with the left
 *  panel, read the tiles and the breakdown, then the leads behind it. Every choice lives in the URL, so a view can be
 *  bookmarked or shared; Saved views keep them by name. */
export function LeadInsightsView() {
  const { filter, setFilter, patch } = useUrlFilter();
  const layoutKey = leadLayoutKey(useSession((s) => s.user?.signed_in_user?.id ?? s.user?.id ?? ""));
  const layout = useAnalysisLayout();
  const [choosing, setChoosing] = React.useState(false);
  // Someone who sees only their own leads gets the summary by Lead source instead of by salesperson.
  const ownOnly = useSession((s) => !s.user?.has_reportees && !s.user?.whole_org);
  const defaultGroup = ownOnly ? "lead_source" : "owner";
  const query = useLeadSummary(filter.group_by ? filter : { ...filter, group_by: defaultGroup });
  const s = query.data;
  const facets = s?.facets ?? [];
  const groups = visibleGroups(facets, layout.layouts[layoutKey], LEAD_OPTIONAL_GROUPS);
  const groupBy = filter.group_by || defaultGroup;
  const breakdownGroups = facets.filter((f) => BREAKDOWN_GROUPS.includes(f.key) && !(ownOnly && f.key === "owner"));

  const pickRow = (row: SummaryRow) => {
    const current = selectedOf(filter, groupBy);
    const next = current.includes(row.value) ? current.filter((v) => v !== row.value) : [...current, row.value];
    patch(withSelection(filter, groupBy, next));
  };

  return (
    <main className="min-w-0 flex-1 px-4 pb-10 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-[1600px]">
        <DashboardHeader
          eyebrow="Lead Insights"
          title={s ? `Leads · ${s.fy_label}` : "Lead Insights"}
          meta={ownOnly ? "Your own leads, broken down any way you like." : "Your leads and your team's, broken down any way you like."}
          updatedAt={query.dataUpdatedAt}
          updating={query.isFetching}
          actions={<SavedViewsMenu filter={filter} onOpen={(f) => setFilter(f)} hooks={leadViewHooks} />}
        />

        {query.isLoading ? (
          <LoadingState />
        ) : query.isError || !s ? (
          <QueryErrorState error={query.error} onRetry={() => query.refetch()} />
        ) : (
          <div className="grid items-start gap-5 lg:grid-cols-[220px_minmax(0,1fr)]">
            <FilterPanel
              facets={facets}
              groups={groups}
              filter={filter}
              patch={patch}
              // The facets still describe the previous choice until the answer arrives.
              stale={query.isPlaceholderData}
              updating={query.isFetching}
              onChoose={() => setChoosing(true)}
              onReset={() => setFilter(Object.fromEntries(Object.entries(filter).filter(([k]) => k === "group_by")))}
              useSearch={useLeadFacetSearch}
            />
            <div className="flex min-w-0 flex-col gap-4">
              <Chips facets={facets} fixed={(key) => key === "fy"} filter={filter} patch={patch} />
              <KpiStrip
                heading={statusPhrase(s)}
                total={s.total}
                fyLabel={s.fy_label}
                priorLabel={s.prior_label}
                priorTotal={s.prior_total}
                quarters={s.quarters}
                format={formatCount}
                filter={filter}
                patch={patch}
              />
              <SummaryTable
                s={s}
                groups={breakdownGroups}
                format={formatCount}
                picked={selectedOf(filter, groupBy)}
                onGroupBy={(k) => patch({ group_by: k === defaultGroup ? "" : k })}
                onPick={pickRow}
              />
              <LeadRecordsGrid filter={filter} patch={patch} />
            </div>
          </div>
        )}
      </div>
      {choosing && s ? (
        <ChooseFiltersDialog
          facets={facets}
          groups={groups}
          onClose={() => setChoosing(false)}
          onDefault={() => {
            layout.resetLayout(layoutKey);
            setChoosing(false);
          }}
          onApply={(g) => {
            layout.setLayout(layoutKey, g);
            setChoosing(false);
          }}
        />
      ) : null}
    </main>
  );
}

/** What the total tile counts, in words: "Open leads", "Open or converted leads", "All leads". */
function statusPhrase(s: LeadSummary): string {
  const picked = s.facets.find((f) => f.key === "status")?.values.filter((v) => v.selected).map((v) => v.label) ?? [];
  if (!picked.length || picked.length === 3) return "All leads";
  return `${picked.length === 1 ? picked[0] : `${picked.slice(0, -1).join(", ")} or ${picked[picked.length - 1].toLowerCase()}`} leads`;
}
