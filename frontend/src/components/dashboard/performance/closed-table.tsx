"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight } from "lucide-react";

import { ExportButton } from "@/components/forms/export-button";
import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import type { UrlFilter } from "@/hooks/use-url-filter";
import { fetchAllPerformanceClosed, usePerformanceClosed, type ClosedOutcome, type ClosedRow, type ClosedSort, type PeriodBucket } from "@/lib/api/analytics";
import { opportunitiesHref } from "@/lib/api/opportunities";
import type { ExportColumn } from "@/lib/export";
import { formatDayMonYear } from "@/lib/format-date";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { Empty, Pager, PillTabs, Person, ROW, SortTh, TD } from "@/components/shared/glass-kit";

const PER_PAGE = 8;
export type ClosedTab = "all" | ClosedOutcome;

/** "Q3" for a close date, from the FY's quarters (blank outside them). */
export function quarterOf(iso: string | null, quarters: PeriodBucket[]) {
  if (!iso) return "";
  const i = quarters.findIndex((q) => q.start <= iso && iso <= q.end);
  return i < 0 ? "" : `Q${i + 1}`;
}

export function ResultCell({ r }: { r: ClosedRow }) {
  return r.outcome === "won" ? (
    <span className="inline-flex items-center gap-[7px] text-sm font-medium text-ink-body">
      <i aria-hidden className="size-2 flex-none rounded-full bg-ink" />
      Won
    </span>
  ) : (
    <>
      <span className="inline-flex items-center gap-[7px] text-sm text-ink-muted">
        <i aria-hidden className="size-2 flex-none rounded-full bg-forecast-pipeline" />
        Lost
      </span>
      <div className="mt-0.5 truncate text-xs text-ink-muted">{r.loss_reason ?? "No reason recorded"}</div>
    </>
  );
}

const exportColumns = (quarters: PeriodBucket[]): ExportColumn<ClosedRow>[] => [
  { header: "ID", value: (r) => r.code },
  { header: "Legacy ID", value: (r) => r.legacy_code },
  { header: "Opportunity", value: (r) => r.name },
  { header: "Account", value: (r) => r.account_name },
  { header: "Owner", value: (r) => r.owner_name },
  { header: "Reporting manager", value: (r) => r.manager_name },
  { header: "Result", value: (r) => (r.outcome === "won" ? "Won" : "Lost") },
  { header: "Loss reason", value: (r) => r.loss_reason },
  { header: "Value (USD)", value: (r) => r.value, money: true },
  { header: "Closed", value: (r) => r.actual_close_date },
  { header: "Quarter", value: (r) => quarterOf(r.actual_close_date, quarters) },
];

/** Zone 4: the closed records behind every number above; tabs, sortable headers, server-side paging. */
export function ClosedTable({
  filter,
  tab,
  counts,
  summary,
  sort,
  skip,
  quarters,
  tabDrill,
  onTab,
  onSort,
  onPage,
  onReset,
}: {
  filter: UrlFilter;
  tab: ClosedTab;
  counts: Record<ClosedTab, number>;
  summary: string;
  sort: ClosedSort;
  skip: number;
  quarters: PeriodBucket[];
  tabDrill: Record<ClosedTab, Record<string, string>>;
  onTab: (t: ClosedTab) => void;
  onSort: (s: ClosedSort) => void;
  onPage: (skip: number) => void;
  onReset: () => void;
}) {
  const router = useRouter();
  const q = usePerformanceClosed(filter, {
    outcome: tab === "all" ? undefined : tab,
    sort,
    skip,
    limit: PER_PAGE,
  });

  return (
    <section
      aria-labelledby="cl-h"
      className="col-span-full flex min-w-0 flex-col rounded-card border border-glass-line bg-glass-card pt-5 pb-4 shadow-card backdrop-blur-[var(--blur-card)] sm:pt-6"
    >
      <div className="mb-4 flex flex-wrap items-start gap-3 px-5 sm:px-6">
        <div className="min-w-0">
          <h2 id="cl-h" className="text-md font-semibold text-ink">
            Closed opportunities
          </h2>
          <p className="mt-1 text-xs text-ink-muted">{summary} · select a row to open the record</p>
        </div>
        <ExportButton
          size="sm"
          className="ml-auto"
          title={tab === "all" ? "Closed opportunities" : `Closed ${tab} opportunities`}
          columns={exportColumns(quarters)}
          rows={() => fetchAllPerformanceClosed(filter, { outcome: tab === "all" ? undefined : tab, sort })}
          disabled={!q.data?.total}
        />
        <Link
          href={opportunitiesHref(tabDrill[tab])}
          className="inline-flex items-center gap-1 text-sm font-medium text-link hover:underline hover:underline-offset-3"
        >
          Open in opportunities <ArrowRight className="size-4" aria-hidden />
        </Link>
      </div>
      <PillTabs
        label="Which deals"
        className="px-5 pb-3 sm:px-6"
        value={tab}
        onChange={onTab}
        tabs={[
          { key: "all", label: "All closed", count: counts.all },
          { key: "won", label: "Won", count: counts.won },
          { key: "lost", label: "Lost", count: counts.lost },
        ]}
      />
      {q.isLoading ? (
        <LoadingState />
      ) : q.isError || !q.data ? (
        <QueryErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : q.data.items.length === 0 ? (
        <Empty>
          Nothing closed in this period for these filters.{" "}
          <button type="button" onClick={onReset} className="font-medium text-link hover:underline">
            Reset filters
          </button>
        </Empty>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] table-fixed border-collapse text-sm">
              <colgroup>
                <col className="w-[30%]" />
                <col className="w-[20%]" />
                <col className="w-[20%]" />
                <col className="w-[10%]" />
                <col className="w-[12%]" />
                <col className="w-[8%]" />
              </colgroup>
              <thead className="border-b border-line">
                <tr>
                  <SortTh label="Opportunity" active={sort === "name"} dir="asc" onSort={() => onSort("name")} />
                  <SortTh label="Owner / manager" />
                  <SortTh label="Result" />
                  <SortTh label="Value" active={sort === "value"} dir="desc" onSort={() => onSort("value")} right />
                  <SortTh label="Closed" active={sort === "closed"} dir="desc" onSort={() => onSort("closed")} />
                  <SortTh label="Quarter" right />
                </tr>
              </thead>
              <tbody>
                {q.data.items.map((r) => {
                  const open = () => router.push(`/opportunities/${r.id}`);
                  return (
                    <tr key={r.id} tabIndex={0} onClick={open} onKeyDown={(e) => e.key === "Enter" && open()} className={ROW}>
                      <td className={TD}>
                        <div className="truncate font-medium text-ink" title={r.name}>
                          {r.name}
                        </div>
                        <div className="mt-0.5 truncate text-xs text-ink-muted">
                          {r.code} · {r.account_name}
                        </div>
                      </td>
                      <td className={TD}>
                        <Person name={r.owner_name} sub={r.manager_name || "No reporting manager"} />
                      </td>
                      <td className={TD}>
                        <ResultCell r={r} />
                      </td>
                      <td className={cn(TD, "text-right font-semibold text-ink tabular-nums")}>{formatMoney(r.value)}</td>
                      <td className={cn(TD, "tabular-nums")}>{r.actual_close_date ? formatDayMonYear(r.actual_close_date) : "—"}</td>
                      <td className={cn(TD, "text-right tabular-nums")}>{quarterOf(r.actual_close_date, quarters)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pager skip={skip} limit={PER_PAGE} total={q.data.total} onPage={onPage} />
        </>
      )}
    </section>
  );
}
