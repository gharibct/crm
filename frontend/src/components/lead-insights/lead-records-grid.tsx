"use client";

import Link from "next/link";
import { Search } from "lucide-react";

import { EmptyState } from "@/components/forms/empty-state";
import { ExportButton } from "@/components/forms/export-button";
import { Card, Pager, SortTh } from "@/components/shared/glass-kit";
import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Input } from "@/components/ui/input";
import type { UrlFilter } from "@/hooks/use-url-filter";
import { fetchAllLeadRecords, useLeadRecords, type LeadRecord } from "@/lib/api/lead-insights";
import { formatDayMonYear } from "@/lib/format-date";
import { cn } from "@/lib/utils";

const LIMIT = 10; // as Sales Insights' deal grid

/** The leads behind the figures: our list columns. Search, sort and page are server-side; a row opens the lead. */
export function LeadRecordsGrid({ filter, patch }: { filter: UrlFilter; patch: (changes: UrlFilter) => void }) {
  const skip = Number(filter.skip) || 0;
  const sort = filter.sort || "-created";
  const query = useLeadRecords(filter, skip, LIMIT);
  const page = query.data;
  const sortBy = (field: string) => patch({ sort: sort === `-${field}` ? field : `-${field}`, skip: "" });
  const th = (label: string, field?: string) => (
    <SortTh
      label={label}
      active={!!field && sort.replace("-", "") === field}
      dir={sort.startsWith("-") ? "desc" : "asc"}
      onSort={field ? () => sortBy(field) : undefined}
    />
  );
  const td = "border-b border-line px-2.5 py-2.5 align-middle first:pl-6 last:pr-6";

  return (
    <Card
      className="p-0 sm:p-0"
      title={<span className="block px-5 pt-5 sm:px-6 sm:pt-6">The leads behind these numbers</span>}
      subtitle={<span className="block px-5 sm:px-6">{page ? `${page.total.toLocaleString()} ${page.total === 1 ? "lead" : "leads"}` : " "}</span>}
      aside={
        <div className="flex items-center gap-2 px-5 pt-5 sm:px-6 sm:pt-6">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-field-icon" />
            <Input
              aria-label="Search leads"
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
            title="Lead Insights leads"
            disabled={!page?.total}
            rows={() => fetchAllLeadRecords(filter)}
            columns={[
              { header: "Code", value: (r: LeadRecord) => r.code },
              { header: "Name", value: (r) => r.name },
              { header: "Account", value: (r) => r.account },
              { header: "Owner", value: (r) => r.owner },
              { header: "Stage", value: (r) => r.stage },
              { header: "Lead status", value: (r) => r.status },
              { header: "Lead type", value: (r) => r.lead_type },
              { header: "Lead source", value: (r) => r.lead_source },
              { header: "Created", value: (r) => r.created },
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
          <EmptyState>No leads match these filters.</EmptyState>
        </div>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-sm">
              <thead>
                <tr>
                  {th("Lead", "name")}
                  {th("Owner")}
                  {th("Stage")}
                  {th("Type and source")}
                  {th("Created", "created")}
                </tr>
              </thead>
              <tbody>
                {page.items.map((r) => (
                  <tr key={r.id} className="hover:[&>td]:bg-brand-wash/70">
                    <td className={td}>
                      <Link href={`/leads/${r.id}`} className="font-medium text-ink hover:text-link hover:underline">
                        {r.name}
                      </Link>
                      <div className="text-xs text-ink-muted">
                        {r.code} · {r.account}
                      </div>
                    </td>
                    <td className={td}>{r.owner}</td>
                    <td className={td}>
                      <div>{r.stage}</div>
                      <div className="text-xs text-ink-muted">
                        {r.status}
                        {r.converted_opportunity_id ? (
                          <>
                            {" · "}
                            <Link href={`/opportunities/${r.converted_opportunity_id}`} className="text-link hover:underline">
                              Open the opportunity
                            </Link>
                          </>
                        ) : null}
                      </div>
                    </td>
                    <td className={td}>
                      <div>{r.lead_type}</div>
                      <div className="text-xs text-ink-muted">{r.lead_source}</div>
                    </td>
                    <td className={cn(td, "whitespace-nowrap")}>{formatDayMonYear(r.created)}</td>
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
