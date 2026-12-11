"use client";

import Link from "next/link";
import { Search } from "lucide-react";

import { EmptyState } from "@/components/forms/empty-state";
import { ExportButton } from "@/components/forms/export-button";
import { Card, CodePill, Pager, SortTh } from "@/components/shared/glass-kit";
import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Input } from "@/components/ui/input";
import type { UrlFilter } from "@/hooks/use-url-filter";
import { fetchAllAnalysisRecords, useAnalysisRecords, type AnalysisRecord } from "@/lib/api/analysis";
import { formatDayMonYear } from "@/lib/format-date";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

const LIMIT = 10; // user decision 2026-12-11

/** The deals behind the figures: our list columns plus what each adds under the filters.
 *  Search, sort and page are server-side; a row opens the record. */
export function RecordsGrid({
  filter,
  patch,
  amountLabel,
  format,
}: {
  filter: UrlFilter;
  patch: (changes: UrlFilter) => void;
  amountLabel: string;
  format: (n: number) => string;
}) {
  const skip = Number(filter.skip) || 0;
  const sort = filter.sort || "-amount";
  const query = useAnalysisRecords(filter, skip, LIMIT);
  const page = query.data;
  const sortBy = (field: string) => patch({ sort: sort === `-${field}` ? field : `-${field}`, skip: "" });
  const th = (label: string, field?: string, right?: boolean) => (
    <SortTh
      label={label}
      right={right}
      active={!!field && sort.replace("-", "") === field}
      dir={sort.startsWith("-") ? "desc" : "asc"}
      onSort={field ? () => sortBy(field) : undefined}
    />
  );
  const td = "border-b border-line px-2.5 py-2.5 align-middle first:pl-6 last:pr-6";
  const date = (iso: string | null) => (iso ? formatDayMonYear(iso) : "—");

  return (
    <Card
      className="p-0 sm:p-0"
      title={<span className="block px-5 pt-5 sm:px-6 sm:pt-6">The deals behind these numbers</span>}
      subtitle={<span className="block px-5 sm:px-6">{page ? `${page.total} ${page.total === 1 ? "deal" : "deals"}` : " "}</span>}
      aside={
        <div className="flex items-center gap-2 px-5 pt-5 sm:px-6 sm:pt-6">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-field-icon" />
            <Input
              aria-label="Search records"
              className="h-9 w-56 pl-8 text-sm"
              placeholder="Code, name or account"
              defaultValue={filter.q ?? ""}
              onKeyDown={(e) => {
                if (e.key === "Enter") patch({ q: e.currentTarget.value.trim(), skip: "" });
              }}
              onBlur={(e) => {
                if (e.currentTarget.value.trim() !== (filter.q ?? "")) patch({ q: e.currentTarget.value.trim(), skip: "" });
              }}
            />
          </div>
          <ExportButton
            size="sm"
            title="Sales Insights deals"
            disabled={!page?.total}
            rows={() => fetchAllAnalysisRecords(filter)}
            columns={[
              { header: "Code", value: (r: AnalysisRecord) => r.code },
              { header: "Name", value: (r) => r.name },
              { header: "Account", value: (r) => r.account },
              { header: "Owner", value: (r) => r.owner },
              { header: "Stage", value: (r) => r.stage },
              { header: "Funnel", value: (r) => r.funnel ?? "" },
              { header: "Deal status", value: (r) => r.outcome ?? "" },
              { header: "Probability %", value: (r) => r.probability },
              { header: "Expected close", value: (r) => r.expected_close ?? "" },
              { header: "Actual close", value: (r) => r.actual_close ?? "" },
              { header: "Value (USD)", value: (r) => r.value_usd, money: true },
              { header: amountLabel, value: (r) => r.amount, money: true },
            ]}
          />
        </div>
      }
    >
      {query.isLoading ? (
        <LoadingState />
      ) : query.isError || !page ? (
        <QueryErrorState error={query.error} onRetry={() => query.refetch()} className="m-6" />
      ) : page.items.length === 0 ? (
        <div className="px-6 pb-6">
          <EmptyState>No records match these filters.</EmptyState>
        </div>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-sm">
              <thead>
                <tr>
                  {th("Opportunity", "name")}
                  {th("Owner")}
                  {th("Stage")}
                  {th("Close", "close")}
                  {th("Value", undefined, true)}
                  {th(amountLabel, "amount", true)}
                </tr>
              </thead>
              <tbody>
                {page.items.map((r) => (
                  <tr key={r.id} className="hover:[&>td]:bg-brand-wash/70">
                    <td className={td}>
                      <Link href={`/opportunities/${r.id}`} className="font-medium text-ink hover:text-link hover:underline">
                        {r.name}
                      </Link>
                      <div className="text-xs text-ink-muted">
                        {r.code} · {r.account}
                      </div>
                    </td>
                    <td className={td}>{r.owner}</td>
                    <td className={td}>
                      <div className="flex items-center gap-2">
                        {r.funnel ? <CodePill code={r.funnel} /> : null}
                        <span>{r.stage}</span>
                      </div>
                      {r.outcome ? <div className="text-xs text-ink-muted">{r.outcome}</div> : null}
                    </td>
                    <td className={cn(td, "whitespace-nowrap")}>
                      {r.actual_close ? date(r.actual_close) : `Exp. ${date(r.expected_close)}`}
                    </td>
                    <td className={cn(td, "text-right tabular-nums")}>{formatMoney(r.value_usd)}</td>
                    <td className={cn(td, "text-right font-medium tabular-nums")}>{format(r.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="pb-4">
            <Pager skip={skip} limit={LIMIT} total={page.total} onPage={(s) => patch({ skip: s ? String(s) : "" })} />
          </div>
        </>
      )}
    </Card>
  );
}
