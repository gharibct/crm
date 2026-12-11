"use client";

import * as React from "react";
import { ChevronDown, Download } from "lucide-react";

import { EmptyState } from "@/components/forms/empty-state";
import { SelectFilter } from "@/components/forms/filter-toolbar";
import { ReportGrid, filterAndSort, nextSort, type ReportSort } from "@/components/reports/report-table";
import { DashFilterBar } from "@/components/shared/dash-filter-bar";
import { Card, PillTabs } from "@/components/shared/glass-kit";
import { DashboardHeader } from "@/components/shared/page-header";
import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useMeasureFilter } from "@/hooks/use-measure-filter";
import {
  exportFunnelMatrix,
  MEASURE_LABELS,
  useFunnelMatrix,
  type ExportFormat,
  type MatrixGrain,
  type MatrixOutcome,
  type MatrixTeam,
  type Measure,
} from "@/lib/api/analytics";
import { currentFy, useConfig } from "@/lib/api/config";
import { usePageBanner } from "@/stores/page-banner";
import { useSession } from "@/stores/session";
import { PivotTable } from "./funnel-matrix/pivot-table";

const OUTCOMES: { key: MatrixOutcome; label: string }[] = [
  { key: "funnel", label: "Funnel-wise" },
  { key: "won", label: "Won" },
  { key: "lost", label: "Lost" },
  { key: "hold", label: "Hold" },
];
const GRAINS: { key: MatrixGrain; label: string }[] = [
  { key: "year", label: "Year" },
  { key: "quarter", label: "Quarter" },
  { key: "month", label: "Month" },
  { key: "all", label: "All" },
];

function Combo({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-sm font-medium text-ink-muted">{label}</span>
      {children}
    </div>
  );
}

/** Funnel & Performance Matrix: count and value of every deal by salesperson, funnel bucket (L3 to Lost, Hold) and
 *  financial period, with the deals behind the figures. Built for checking migrated data person by person.
 *  Every choice lives in the URL, so a view can be bookmarked or shared. The route fixes `measure` (decision
 *  2026-12-11): Sales places deals at their close dates at full value; Revenue at their revenue dates. */
export function FunnelMatrixView({ measure }: { measure: Measure }) {
  const { filter, setFilter, patch } = useMeasureFilter(measure);
  const cfg = useConfig().data;
  const user = useSession((s) => s.user);
  const banner = usePageBanner();
  const query = useFunnelMatrix(filter);
  const m = query.data;
  const [sort, setSort] = React.useState<ReportSort>(null);

  const outcome = (filter.outcome as MatrixOutcome) || "funnel";
  const grain = (filter.period_by as MatrixGrain) || "year";
  // My records is the default for everyone (user decision 2026-12-02).
  const team = (filter.team as MatrixTeam) || m?.team || "me";
  const fyId = filter.all_years === "true" ? "all" : filter.fy_id || currentFy(cfg)?.id || "";
  const rows = React.useMemo(() => (m ? filterAndSort(m.detail_columns, m.detail, "", sort) : []), [m, sort]);
  const hasTeam = !!user?.has_reportees || !!user?.whole_org;

  // Loading looks the same on every screen (user decision 2026-12-02): LoadingState on the first load only; a refetch
  // keeps the old figures on screen and an export reports through the banner, with no overlay.
  const download = (format: ExportFormat) =>
    exportFunnelMatrix(filter, format).then(
      () => banner.showSuccess(`Matrix exported as ${format === "csv" ? "CSV" : "Excel"}.`),
      () => banner.showError("Could not export the matrix.")
    );

  return (
    <main className="min-w-0 flex-1 px-4 pb-10 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-[1400px]">
        <DashboardHeader
          eyebrow={`${MEASURE_LABELS[measure]} analysis · Funnel matrix`}
          title="Funnel & Performance Matrix"
          meta={m ? `${m.fy_label} · deals by salesperson, funnel and period · ${m.reporting_currency}` : "Deals by salesperson, funnel and period"}
          updatedAt={query.dataUpdatedAt}
          actions={
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" disabled={!m?.deal_count}>
                  <Download className="size-4" /> Export <ChevronDown className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                <DropdownMenuItem onSelect={() => download("xlsx")}>Excel (.xlsx) · summary + detail</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => download("csv")}>CSV (.csv) · detail only</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          }
        />

        {/* Whose records, always expanded above the filter row (user decision 2026-12-02). */}
        {hasTeam ? (
          <PillTabs<MatrixTeam>
            label="Records"
            className="mb-3"
            value={team}
            onChange={(t) => patch({ team: t === "me" ? "" : t })}
            tabs={[
              { key: "me", label: "My records" },
              { key: "team", label: "My team" },
              ...(user?.whole_org ? [{ key: "all" as const, label: "Everyone" }] : []),
            ]}
          />
        ) : null}
        <DashFilterBar
          filter={filter}
          onChange={setFilter}
          showPeriod={false}
          showMore={false}
          leading={
            <>
              <Combo label="Funnel">
                <SelectFilter aria-label="Funnel" width="md" value={outcome} onChange={(e) => patch({ outcome: e.target.value === "funnel" ? "" : e.target.value })}>
                  {OUTCOMES.map((o) => (
                    <option key={o.key} value={o.key}>{o.label}</option>
                  ))}
                </SelectFilter>
              </Combo>
              <Combo label="Year">
                <SelectFilter
                  aria-label="Financial year"
                  width="md"
                  value={fyId}
                  onChange={(e) => (e.target.value === "all" ? patch({ all_years: "true", fy_id: "" }) : patch({ all_years: "", fy_id: e.target.value }))}
                >
                  {(cfg?.financial_years ?? []).map((fy) => (
                    <option key={fy.id} value={fy.id}>{fy.label}</option>
                  ))}
                  <option value="all">All years</option>
                </SelectFilter>
              </Combo>
            </>
          }
        />

        {query.isLoading ? (
          <LoadingState />
        ) : query.isError || !m ? (
          <QueryErrorState error={query.error} onRetry={() => query.refetch()} />
        ) : (
          <div className="flex flex-col gap-4">
            <Card
              title="Summary"
              subtitle={`${m.deal_count} ${m.deal_count === 1 ? "deal" : "deals"} · counts and ${m.reporting_currency} value. ${
                measure === "sales"
                  ? "A closed deal sits in the period of its actual close date at its full value; an open or on-hold deal at its expected close date (none: No date)."
                  : "A lost deal sits at its actual close date; a won, open or on-hold deal in the periods of its revenue rows (no rows: No date, or a won deal's close date)."
              }`}
              aside={
                <Combo label="Columns">
                  <SelectFilter aria-label="Columns" width="sm" value={grain} onChange={(e) => patch({ period_by: e.target.value === "year" ? "" : e.target.value })}>
                    {GRAINS.map((g) => (
                      <option key={g.key} value={g.key}>{g.label}</option>
                    ))}
                  </SelectFilter>
                </Combo>
              }
            >
              {m.pivot.length ? <PivotTable m={m} /> : <EmptyState>No deals for these choices.</EmptyState>}
            </Card>

            <div>
              <div className="mb-2 flex flex-wrap items-center gap-3">
                <h2 className="text-md font-semibold text-ink">Opportunities</h2>
                <span className="text-sm text-ink-body tabular-nums">
                  <b className="text-ink">{rows.length}</b> {rows.length === 1 ? "row" : "rows"}
                  {m.truncated ? <span className="ml-2 font-semibold text-warning">Only the first 5,000 opportunities are listed; narrow the filters.</span> : null}
                </span>
                <Button variant="outline" size="sm" className="ml-auto" disabled={!m.deal_count} onClick={() => download("xlsx")}>
                  <Download className="size-4" /> Export to Excel
                </Button>
              </div>
              {rows.length ? (
                <ReportGrid columns={m.detail_columns} rows={rows} sort={sort} onSort={(k) => setSort((s) => nextSort(s, k))} />
              ) : (
                <EmptyState>No opportunities for these choices.</EmptyState>
              )}
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
