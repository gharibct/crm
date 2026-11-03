"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Download } from "lucide-react";

import { kpiValue } from "@/components/dashboard/pipeline-dashboard-view";
import { EmptyState } from "@/components/forms/empty-state";
import { FilterToolbar, SelectFilter } from "@/components/forms/filter-toolbar";
import { DashFilterBar } from "@/components/shared/dash-filter-bar";
import { KpiTile, LoadingState, PageShell } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { useUrlFilter } from "@/hooks/use-url-filter";
import { exportReport, useReport, useReportCatalogue, type ReportColumn, type ReportRow } from "@/lib/api/analytics";
import { MAIN_STATUSES } from "@/lib/api/config";
import { STATES, initiativesHref } from "@/lib/api/initiatives";
import { activeClassifications, useSalesStructure } from "@/lib/api/sales-structure";
import { formatDayMonYear } from "@/lib/format-date";
import { formatMoney, formatPct } from "@/lib/money";
import { usePageBanner } from "@/stores/page-banner";

function cell(c: ReportColumn, v: ReportRow[string]) {
  if (v === null || v === undefined || v === "") return c.kind === "money" || c.kind === "pct" ? "N/A" : "—";
  if (c.kind === "money") return formatMoney(Number(v));
  if (c.kind === "pct") return formatPct(Number(v), 1);
  if (c.kind === "number") return Number(v).toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (c.kind === "date") return formatDayMonYear(String(v));
  return String(v);
}

/** Report Viewer: filters, summary, tabular results, row navigation and Excel export. */
export function ReportViewerView({ id }: { id: string }) {
  const router = useRouter();
  const banner = usePageBanner();
  const structure = useSalesStructure().data;
  const info = useReportCatalogue().data?.find((r) => r.id === id);
  const { filter, setFilter, patch } = useUrlFilter();
  const report = useReport(id, filter);
  const r = report.data;

  return (
    <PageShell
      crumbs={[{ label: "Reports", href: "/reports" }, { label: info?.title ?? "Report" }]}
      title={info?.title ?? "Report"}
      subtitle={r ? `${r.description} · ${r.period_label} · ${r.reporting_currency}` : info?.description}
      actions={
        <Button
          variant="outline"
          disabled={!r?.rows.length}
          onClick={() => exportReport(id, filter).then(() => banner.showSuccess("Report exported."), () => banner.showError("Could not export the report."))}
        >
          <Download className="size-4" /> Export to Excel
        </Button>
      }
    >
      <DashFilterBar filter={filter} onChange={setFilter} />
      {info?.params.length ? (
        <FilterToolbar>
          {info.params.includes("main_status") ? (
            <SelectFilter aria-label="Main Status" width="xl" value={filter.main_status ?? ""} onChange={(e) => patch({ main_status: e.target.value })}>
              <option value="">Main Status [All]</option>
              {MAIN_STATUSES.map((m) => <option key={m} value={m}>{m}</option>)}
            </SelectFilter>
          ) : null}
          {info.params.includes("state") ? (
            <SelectFilter aria-label="State" width="xl" value={filter.state ?? ""} onChange={(e) => patch({ state: e.target.value })}>
              <option value="">State [All]</option>
              {STATES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </SelectFilter>
          ) : null}
          {info.params.includes("classification_id") ? (
            <SelectFilter aria-label="Classification" width="xl" value={filter.classification_id ?? ""} onChange={(e) => patch({ classification_id: e.target.value })}>
              <option value="">SBU (default)</option>
              {activeClassifications(structure).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </SelectFilter>
          ) : null}
        </FilterToolbar>
      ) : null}
      {report.isLoading ? (
        <LoadingState />
      ) : report.isError || !r ? (
        <QueryErrorState error={report.error} onRetry={() => report.refetch()} />
      ) : (
        <>
          {r.kpis.length ? (
            <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
              {r.kpis.map((k) => (
                <KpiTile key={k.key} label={k.label} value={kpiValue(k)} onClick={Object.keys(k.drill).length ? () => router.push(initiativesHref(k.drill)) : undefined} />
              ))}
            </div>
          ) : null}
          {r.truncated ? <p className="mb-2 text-xs text-amber-700">Only the first 5,000 rows are shown; narrow the filters.</p> : null}
          {!r.rows.length ? (
            <EmptyState>No records for these filters.</EmptyState>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-table-border bg-white">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-table-head-border bg-table-head-bg text-left text-xs font-bold tracking-wide text-table-head-fg uppercase">
                    {r.columns.map((c) => (
                      <th key={c.key} className={`px-3 py-3 ${["money", "count", "pct", "number"].includes(c.kind) ? "text-right" : ""}`}>{c.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-table-divider">
                  {r.rows.map((row, i) => {
                    const href = row._link ?? (row._drill ? initiativesHref(row._drill) : undefined);
                    return (
                      <tr key={i} className={href ? "cursor-pointer hover:bg-slate-50" : undefined} onClick={href ? () => router.push(href) : undefined}>
                        {r.columns.map((c, j) => (
                          <td key={c.key} className={`px-3 py-2 ${["money", "count", "pct", "number"].includes(c.kind) ? "text-right tabular-nums" : ""}`}>
                            {j === 0 && href ? <Link href={href} className="font-medium hover:underline" onClick={(e) => e.stopPropagation()}>{cell(c, row[c.key])}</Link> : cell(c, row[c.key])}
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </PageShell>
  );
}
