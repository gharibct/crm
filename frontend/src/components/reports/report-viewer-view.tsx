"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, ChevronDown, Download, Info } from "lucide-react";

import { kpiValue } from "@/components/dashboard/pipeline-dashboard-view";
import { EmptyState } from "@/components/forms/empty-state";
import { SearchFilter, SelectFilter, type FilterChip } from "@/components/forms/filter-toolbar";
import { DashFilterBar } from "@/components/shared/dash-filter-bar";
import { LoadingState, PageShell } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useUrlFilter } from "@/hooks/use-url-filter";
import { exportReport, useReport, useReportCatalogue, type ExportFormat, type ReportColumn, type ReportRow } from "@/lib/api/analytics";
import { MAIN_STATUSES } from "@/lib/api/config";
import { STATES, initiativesHref } from "@/lib/api/initiatives";
import { activeClassifications, useSalesStructure } from "@/lib/api/sales-structure";
import { formatDayMonYear } from "@/lib/format-date";
import { formatMoney, formatPct } from "@/lib/money";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";
import { ReportDetails } from "./report-details";

// Report viewer, laid out like the Sales Initiatives list: summary cards (clickable when they drill into
// initiatives), the filters, a results line, and the rows in a bordered table. The report API returns
// every row (up to 5,000), so searching and sorting the result run in the browser.

const NUMERIC = ["money", "count", "pct", "number"];
const isNumeric = (c: ReportColumn) => NUMERIC.includes(c.kind);

function cell(c: ReportColumn, v: ReportRow[string]) {
  if (v === null || v === undefined || v === "") return c.kind === "money" || c.kind === "pct" ? "N/A" : "—";
  if (c.kind === "money") return formatMoney(Number(v));
  if (c.kind === "pct") return formatPct(Number(v), 1);
  if (c.kind === "number") return Number(v).toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (c.kind === "date") return formatDayMonYear(String(v));
  return String(v);
}

/** Empty values sort last in either direction; numbers by value, everything else by text (dates are ISO). */
function compare(c: ReportColumn, a: ReportRow[string], b: ReportRow[string]): number {
  const empty = (v: ReportRow[string]) => v === null || v === undefined || v === "";
  if (empty(a) || empty(b)) return Number(empty(a)) - Number(empty(b));
  return isNumeric(c) ? Number(a) - Number(b) : String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
}

export function ReportViewerView({ id }: { id: string }) {
  const router = useRouter();
  const banner = usePageBanner();
  const structure = useSalesStructure().data;
  const info = useReportCatalogue().data?.find((r) => r.id === id);
  const { filter, setFilter, patch } = useUrlFilter();
  const report = useReport(id, filter);
  const r = report.data;
  const [term, setTerm] = React.useState("");
  const [sort, setSort] = React.useState<{ key: string; dir: 1 | -1 } | null>(null);
  const [details, setDetails] = React.useState(false);

  const rows = React.useMemo(() => {
    if (!r) return [];
    const t = term.trim().toLowerCase();
    const kept = t ? r.rows.filter((row) => r.columns.some((c) => cell(c, row[c.key]).toLowerCase().includes(t))) : r.rows;
    const col = sort && r.columns.find((c) => c.key === sort.key);
    if (!sort || !col) return kept;
    return [...kept].sort((x, y) => {
      // Empty values stay last whichever way the column sorts.
      const empty = (v: ReportRow[string]) => v === null || v === undefined || v === "";
      if (empty(x[col.key]) || empty(y[col.key])) return compare(col, x[col.key], y[col.key]);
      return compare(col, x[col.key], y[col.key]) * sort.dir;
    });
  }, [r, term, sort]);

  const download = (format: ExportFormat) =>
    exportReport(id, filter, format).then(
      () => banner.showSuccess(`Report exported as ${format === "csv" ? "CSV" : "Excel"}.`),
      () => banner.showError("Could not export the report.")
    );
  // The report's own filters join the common ones as removable chips.
  const own: FilterChip[] = [
    filter.main_status && { key: "main_status", label: `Main Status: ${filter.main_status}`, onRemove: () => patch({ main_status: "" }) },
    filter.state && { key: "state", label: `State: ${STATES.find((x) => x.value === filter.state)?.label ?? filter.state}`, onRemove: () => patch({ state: "" }) },
    filter.classification_id && {
      key: "classification_id",
      label: `By: ${activeClassifications(structure).find((c) => c.id === filter.classification_id)?.name ?? "classification"}`,
      onRemove: () => patch({ classification_id: "" }),
    },
  ].filter(Boolean) as FilterChip[];
  const filtersApplied = own.length + Object.entries(filter).filter(([k, v]) => v && ["quarter", "owner_id", "sales_team_id", "geography_id", "region_id"].includes(k)).length + (filter.cls ?? "").split(",").filter(Boolean).length;

  const toggleSort = (key: string) => setSort((s) => (s?.key !== key ? { key, dir: 1 } : s.dir === 1 ? { key, dir: -1 } : null));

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
            const drill = Object.keys(k.drill).length ? () => router.push(initiativesHref(k.drill)) : undefined;
            const body = (
              <>
                <span className="text-[13px] font-semibold text-ink">{k.label}</span>
                <span className="text-[22px] leading-tight font-bold text-ink tabular-nums">{kpiValue(k)}</span>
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
            {info?.params.includes("main_status") ? (
              <SelectFilter aria-label="Main Status" width="xl" value={filter.main_status ?? ""} onChange={(e) => patch({ main_status: e.target.value })}>
                <option value="">Main Status [All]</option>
                {MAIN_STATUSES.map((m) => <option key={m} value={m}>{m}</option>)}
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
          <div className="mb-3 text-sm text-ink-body tabular-nums">
            <b className="text-ink">{rows.length}</b> {rows.length === 1 ? "row" : "rows"}
            {term && rows.length !== r.rows.length ? <span className="text-ink-muted"> of {r.rows.length}</span> : null}
            {r.truncated ? <span className="ml-2 font-semibold text-warning">Only the first 5,000 rows are shown; narrow the filters.</span> : null}
          </div>
          {!rows.length ? (
            <EmptyState>{r.rows.length ? "No rows match the search." : "No records for these filters."}</EmptyState>
          ) : (
            <section aria-label="Report rows" className="overflow-hidden rounded-xl border border-line bg-surface">
              <div className="grid-scroll overflow-x-auto">
                <table className="w-full text-[13px]">
                  <thead>
                    <tr className="bg-surface-subtle text-left text-[11px] tracking-wide text-ink-muted uppercase">
                      {r.columns.map((c, j) => {
                        const dir = sort?.key === c.key ? sort.dir : 0;
                        return (
                          <th key={c.key} aria-sort={dir === 1 ? "ascending" : dir === -1 ? "descending" : "none"} className={cn("px-3 py-2.5 font-semibold", j === 0 && "pl-4", isNumeric(c) && "text-right")}>
                            <button type="button" onClick={() => toggleSort(c.key)} className={cn("inline-flex items-center gap-1 uppercase hover:text-ink", isNumeric(c) && "flex-row-reverse")}>
                              {c.label}
                              {dir === 1 ? <ArrowUp className="size-3" aria-hidden /> : dir === -1 ? <ArrowDown className="size-3" aria-hidden /> : null}
                            </button>
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, i) => {
                      const href = row._link ?? (row._drill ? initiativesHref(row._drill) : undefined);
                      return (
                        <tr key={i} className={cn("border-t border-line-soft hover:bg-table-row-hover", href && "cursor-pointer")} onClick={href ? () => router.push(href) : undefined}>
                          {r.columns.map((c, j) => (
                            <td key={c.key} className={cn("px-3 py-2.5", j === 0 && "pl-4", isNumeric(c) && "text-right tabular-nums")}>
                              {j === 0 && href ? (
                                <Link href={href} className="font-semibold text-ink hover:underline" onClick={(e) => e.stopPropagation()}>{cell(c, row[c.key])}</Link>
                              ) : (
                                cell(c, row[c.key])
                              )}
                            </td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
    </PageShell>
  );
}
