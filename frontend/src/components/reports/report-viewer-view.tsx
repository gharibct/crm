"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, Download, Info } from "lucide-react";

import { kpiValue } from "@/components/dashboard/shared/parts";
import { EmptyState } from "@/components/forms/empty-state";
import { SearchFilter, SelectFilter, type FilterChip } from "@/components/forms/filter-toolbar";
import { DashFilterBar } from "@/components/shared/dash-filter-bar";
import { LoadingState, PageShell } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useUrlFilter } from "@/hooks/use-url-filter";
import { exportReport, useReport, useReportCatalogue, type ExportFormat } from "@/lib/api/analytics";
import { LEAD_STATUS_LABELS, type LeadStatus } from "@/lib/api/leads";
import { STATES, opportunitiesHref } from "@/lib/api/opportunities";
import { activeClassifications, useSalesStructure } from "@/lib/api/sales-structure";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";
import { ReportDetails } from "./report-details";
import { ReportGrid, filterAndSort, nextSort, type ReportSort } from "./report-table";

// Report viewer, laid out like the Opportunities list: summary cards (clickable when they drill into
// opportunities), the filters, a results line, and the rows in a bordered table. The report API returns
// every row (up to 5,000), so searching and sorting the result run in the browser.

export function ReportViewerView({ id }: { id: string }) {
  const router = useRouter();
  const banner = usePageBanner();
  const structure = useSalesStructure().data;
  const info = useReportCatalogue().data?.find((r) => r.id === id);
  const { filter, setFilter, patch } = useUrlFilter();
  const report = useReport(id, filter);
  const r = report.data;
  const [term, setTerm] = React.useState("");
  const [sort, setSort] = React.useState<ReportSort>(null);
  const [details, setDetails] = React.useState(false);

  const rows = React.useMemo(() => (r ? filterAndSort(r.columns, r.rows, term, sort) : []), [r, term, sort]);

  const download = (format: ExportFormat) =>
    exportReport(id, filter, format).then(
      () => banner.showSuccess(`Report exported as ${format === "csv" ? "CSV" : "Excel"}.`),
      () => banner.showError("Could not export the report.")
    );
  // The report's own filters join the common ones as removable chips.
  const own: FilterChip[] = [
    filter.lead_status && { key: "lead_status", label: `Status: ${filter.lead_status}`, onRemove: () => patch({ lead_status: "" }) },
    filter.state && { key: "state", label: `State: ${STATES.find((x) => x.value === filter.state)?.label ?? filter.state}`, onRemove: () => patch({ state: "" }) },
    filter.classification_id && {
      key: "classification_id",
      label: `By: ${activeClassifications(structure).find((c) => c.id === filter.classification_id)?.name ?? "classification"}`,
      onRemove: () => patch({ classification_id: "" }),
    },
  ].filter(Boolean) as FilterChip[];
  const filtersApplied = own.length + Object.entries(filter).filter(([k, v]) => v && ["quarter", "owner_id", "manager_id", "geography_id", "region_id"].includes(k)).length + (filter.cls ?? "").split(",").filter(Boolean).length;

  const toggleSort = (key: string) => setSort((s) => nextSort(s, key));

  return (
    <PageShell
      crumbs={[{ label: "Plan & report" }, { label: "Reports", href: "/reports" }, { label: info?.title ?? "Report" }]}
      title={info?.title ?? "Report"}
      subtitle={r ? `${r.description} · ${r.period_label} · ${r.reporting_currency}` : info?.description}
      actions={
        <>
          <Button variant="outline" aria-pressed={details} onClick={() => setDetails((d) => !d)}>
            <Info className="size-4" /> Details
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" disabled={!r?.rows.length}>
                <Download className="size-4" /> Export <ChevronDown className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              <DropdownMenuItem onSelect={() => download("xlsx")}>Excel (.xlsx) · formatted</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => download("csv")}>CSV (.csv) · plain data</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      }
    >
      {r?.kpis.length ? (
        <div className="mb-4 grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-2.5">
          {r.kpis.map((k) => {
            const drill = Object.keys(k.drill).length ? () => router.push(opportunitiesHref(k.drill)) : undefined;
            const body = (
              <>
                <span className="text-sm font-semibold text-ink">{k.label}</span>
                <span className="text-xl leading-tight font-bold text-ink tabular-nums">{kpiValue(k)}</span>
              </>
            );
            const cls = "flex flex-col gap-0.5 rounded-[10px] border border-line bg-surface px-3.5 py-3 text-left";
            return drill ? (
              <button key={k.key} type="button" onClick={drill} className={cn(cls, "hover:border-field-hover-border")}>{body}</button>
            ) : (
              <div key={k.key} className={cls}>{body}</div>
            );
          })}
        </div>
      ) : null}

      <DashFilterBar
        filter={filter}
        onChange={setFilter}
        extraChips={own}
        leading={<SearchFilter aria-label="Search in this report" placeholder="Search in this report" value={term} onChange={(e) => setTerm(e.target.value)} />}
        extra={
          <>
            {info?.params.includes("lead_status") ? (
              <SelectFilter aria-label="Lead status" width="xl" value={filter.lead_status ?? ""} onChange={(e) => patch({ lead_status: e.target.value })}>
                <option value="">Status [All]</option>
                {(Object.keys(LEAD_STATUS_LABELS) as LeadStatus[]).map((m) => <option key={m} value={m}>{LEAD_STATUS_LABELS[m]}</option>)}
              </SelectFilter>
            ) : null}
            {info?.params.includes("state") ? (
              <SelectFilter aria-label="State" width="xl" value={filter.state ?? ""} onChange={(e) => patch({ state: e.target.value })}>
                <option value="">State [All]</option>
                {STATES.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
              </SelectFilter>
            ) : null}
            {info?.params.includes("classification_id") ? (
              <SelectFilter aria-label="Classification" width="xl" value={filter.classification_id ?? ""} onChange={(e) => patch({ classification_id: e.target.value })}>
                <option value="">SBU (default)</option>
                {activeClassifications(structure).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </SelectFilter>
            ) : null}
          </>
        }
      />
      {details ? <ReportDetails info={info} result={r} filtersApplied={filtersApplied} /> : null}

      {report.isLoading ? (
        <LoadingState />
      ) : report.isError || !r ? (
        <QueryErrorState error={report.error} onRetry={() => report.refetch()} />
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-x-1.5 gap-y-2 text-sm text-ink-body tabular-nums">
            <b className="text-ink">{rows.length}</b> {rows.length === 1 ? "row" : "rows"}
            {term && rows.length !== r.rows.length ? <span className="text-ink-muted"> of {r.rows.length}</span> : null}
            {r.truncated ? <span className="ml-2 font-semibold text-warning">Only the first 5,000 rows are shown; narrow the filters.</span> : null}
            <Button variant="outline" size="sm" className="ml-auto" disabled={!r.rows.length} onClick={() => download("xlsx")}>
              <Download className="size-4" /> Export to Excel
            </Button>
          </div>
          {!rows.length ? (
            <EmptyState>{r.rows.length ? "No rows match the search." : "No records for these filters."}</EmptyState>
          ) : (
            <ReportGrid columns={r.columns} rows={rows} sort={sort} onSort={toggleSort} />
          )}
        </>
      )}
    </PageShell>
  );
}
