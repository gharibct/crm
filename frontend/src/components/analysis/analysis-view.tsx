"use client";

import * as React from "react";

import { DashboardHeader } from "@/components/shared/page-header";
import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { useUrlFilter } from "@/hooks/use-url-filter";
import {
  OUTPUTS,
  isCountOutput,
  selectedOf,
  useAnalysisSummary,
  withSelection,
  type AnalysisOutput,
  type AnalysisSummary,
  type SummaryRow,
} from "@/lib/api/analysis";
import { formatMoney } from "@/lib/money";
import { useAnalysisLayout, visibleGroups } from "@/stores/analysis-layout";
import { useSession } from "@/stores/session";
import { ChooseFiltersDialog } from "./choose-filters-dialog";
import { FilterPanel } from "./filter-panel";
import { Chips, KpiStrip } from "./insight-parts";
import { RecordsGrid } from "./records-grid";
import { SavedViewsMenu } from "./saved-views-menu";
import { SoftSwitch } from "./soft-switch";
import { SummaryTable } from "./summary-table";

/** Sales Insights, formerly Analysis Explorer (decision 2026-12-11; designed by dev, docs/UI_REDESIGN.md): for
 *  every role, over their own visibility. Pick what to count, narrow with the left panel, read the tiles, the
 *  breakdown (with targets where the viewer may see them) and the deals behind it. Plain sales words throughout.
 *  Every choice lives in the URL, so a view can be bookmarked or shared; Saved views keep them by name. */
export function AnalysisView() {
  const { filter, setFilter, patch } = useUrlFilter();
  const userId = useSession((s) => s.user?.signed_in_user?.id ?? s.user?.id ?? "");
  // Someone who sees only their own deals gets the summary by funnel instead of by salesperson.
  const ownOnly = useSession((s) => !s.user?.has_reportees && !s.user?.whole_org);
  const defaultGroup = ownOnly ? "funnel" : "owner";
  const layout = useAnalysisLayout();
  const [choosing, setChoosing] = React.useState(false);
  const query = useAnalysisSummary(filter.group_by ? filter : { ...filter, group_by: defaultGroup });
  const s = query.data;
  const output = OUTPUTS.find((o) => o.value === filter.output)?.value ?? "sales_value";
  const count = isCountOutput(output);
  const format = React.useCallback((n: number) => (count ? n.toLocaleString() : formatMoney(n)), [count]);

  const facets = s?.facets ?? [];
  const groups = visibleGroups(facets, layout.layouts[userId]);
  const groupBy = filter.group_by || defaultGroup;
  const outputInfo = OUTPUTS.find((o) => o.value === output)!;
  // Summary by: Funnel, Region, Salesperson and the classifications except SBU (user decision 2026-12-11: not the
  // periods, which are the columns, nor Deal status, Geography, Manager, Account, Lead source, Business category);
  // no Salesperson for someone who sees only their own deals.
  const breakdownGroups = facets.filter(
    (f) => f.applies && !NO_BREAKDOWN.includes(f.key) && f.code !== "SBU" && !(ownOnly && f.key === "owner"),
  );

  const pickRow = (row: SummaryRow) => {
    const current = selectedOf(filter, groupBy);
    const next = current.includes(row.value) ? current.filter((v) => v !== row.value) : [...current, row.value];
    patch(withSelection(filter, groupBy, next));
  };

  return (
    <main className="min-w-0 flex-1 px-4 pb-10 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-[1600px]">
        <DashboardHeader
          eyebrow="Sales Insights"
          title={s ? `${outputInfo.noun} · ${s.fy_label}` : "Sales Insights"}
          meta={
            ownOnly
              ? "Your own deals, broken down any way you like. Amounts in " + (s?.reporting_currency ?? "USD") + "."
              : "Your deals and your team's, broken down any way you like. Amounts in " + (s?.reporting_currency ?? "USD") + "."
          }
          updatedAt={query.dataUpdatedAt}
          updating={query.isFetching}
          actions={<SavedViewsMenu filter={filter} onOpen={(f) => setFilter(f)} />}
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
              onReset={() => setFilter(Object.fromEntries(Object.entries(filter).filter(([k]) => ["output", "group_by"].includes(k))))}
            />
            <div className="flex min-w-0 flex-col gap-4">
              {/* What is applied, defaults included, at the top. */}
              <Chips
                facets={facets}
                fixed={(key) => key === "fy" || (key === "outcome" && s.output === "weighted_pipeline")}
                filter={filter}
                patch={patch}
              />
              {/* What to count: directly above the KPI boxes it drives, styled as the "Summary by" card header (user
                  decision 2026-12-11). */}
              <section className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-card border border-glass-line bg-glass-card px-5 py-4 shadow-card backdrop-blur-[var(--blur-card)] sm:px-6">
                <h2 className="min-w-0 flex-1 text-md font-semibold text-ink">Show</h2>
                <SoftSwitch<AnalysisOutput>
                  label="Show"
                  options={OUTPUTS}
                  value={output}
                  onChange={(o) =>
                    patch({
                      output: o === "sales_value" ? "" : o,
                      skip: "",
                      ...(o === "weighted_pipeline" ? { outcome: "" } : {}),
                    })
                  }
                  className="justify-end"
                />
              </section>
              <KpiStrip
                heading={statusPhrase(s)}
                total={s.total}
                chip={`${s.deals.toLocaleString()} ${s.deals === 1 ? "deal" : "deals"}`}
                fyLabel={s.fy_label}
                priorLabel={s.prior_label}
                priorTotal={s.prior_total}
                quarters={s.quarters}
                format={format}
                filter={filter}
                patch={patch}
              />
              <SummaryTable
                s={s}
                groups={breakdownGroups}
                format={format}
                picked={selectedOf(filter, groupBy)}
                onGroupBy={(k) => patch({ group_by: k === defaultGroup ? "" : k })}
                onPick={pickRow}
              />
              <RecordsGrid
                filter={filter}
                patch={patch}
                amountLabel={count ? "Value" : outputInfo.noun}
                format={format}
              />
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
            layout.resetLayout(userId);
            setChoosing(false);
          }}
          onApply={(g) => {
            layout.setLayout(userId, g);
            setChoosing(false);
          }}
        />
      ) : null}
    </main>
  );
}

const NO_BREAKDOWN = ["fy", "quarter", "month", "outcome", "geography", "manager", "account", "lead_source", "business_category"];

/** What the total tile counts, in words: "Won", "Won or open", from the Deal status selection. */
function statusPhrase(s: AnalysisSummary): string {
  if (s.output === "weighted_pipeline") return "Open";
  const picked = s.facets.find((f) => f.key === "outcome")?.values.filter((v) => v.selected).map((v) => v.label) ?? [];
  if (!picked.length || picked.length === 4) return "All deals";
  return picked.length === 1 ? picked[0] : `${picked.slice(0, -1).join(", ")} or ${picked[picked.length - 1].toLowerCase()}`;
}
