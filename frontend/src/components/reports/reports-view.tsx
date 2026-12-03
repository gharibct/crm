"use client";

import * as React from "react";
import Link from "next/link";
import { ChevronRight, FileSpreadsheet } from "lucide-react";

import { EmptyState } from "@/components/forms/empty-state";
import { FilterToolbar, SearchFilter } from "@/components/forms/filter-toolbar";
import { LoadingState, PageShell } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { useUrlFilter } from "@/hooks/use-url-filter";
import { useReportCatalogue, type ReportInfo } from "@/lib/api/analytics";
import { cn } from "@/lib/utils";

// Reports catalogue, laid out like the Opportunities list: one card per report group (count, click
// to narrow), a search line, and the reports in a single bordered list under group headings. The
// catalogue is a short fixed list, so search and grouping run in the browser.

const DOTS = ["bg-group-prospect", "bg-group-lead", "bg-group-opportunity", "bg-brand", "bg-group-opportunity-l2"];

/** What a report can be narrowed by besides the common dashboard filters. */
const PARAM_LABELS: Record<string, string> = { lead_status: "Lead status", state: "State", classification_id: "Classification" };
const paramLabel = (p: string) => PARAM_LABELS[p] ?? p.replace(/_id$/, "").replace(/_/g, " ");

function matches(r: ReportInfo, term: string) {
  const t = term.trim().toLowerCase();
  return !t || `${r.title} ${r.description} ${r.group}`.toLowerCase().includes(t);
}

export function ReportsView() {
  const catalogue = useReportCatalogue();
  const { filter, patch, setFilter } = useUrlFilter();
  const all = catalogue.data ?? [];
  const groups = [...new Set(all.map((r) => r.group))];
  const term = filter.search ?? "";
  const group = groups.includes(filter.group) ? filter.group : "";
  // Cards count what the search leaves, so a search never shows a card that opens an empty list.
  const found = all.filter((r) => matches(r, term));
  const shown = found.filter((r) => !group || r.group === group);
  const cards = [{ key: "", label: "All reports", count: found.length, dot: "bg-ink-muted" }, ...groups.map((g, i) => ({ key: g, label: g, count: found.filter((r) => r.group === g).length, dot: DOTS[i % DOTS.length] }))];

  return (
    <PageShell
      crumbs={[{ label: "Plan & report" }, { label: "Reports" }]}
      title="Reports"
      subtitle="Predefined reports using the same definitions as the dashboards. Every report exports to Excel."
    >
      {catalogue.isLoading ? (
        <LoadingState />
      ) : catalogue.isError ? (
        <QueryErrorState error={catalogue.error} onRetry={() => catalogue.refetch()} />
      ) : (
        <>
          <div role="group" aria-label="Report groups" className="mb-4 grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-2.5">
            {cards.map((c) => {
              const on = group === c.key;
              return (
                <button
                  key={c.key || "all"}
                  type="button"
                  aria-pressed={on}
                  onClick={() => patch({ group: c.key })}
                  className={cn(
                    "flex flex-col gap-0.5 rounded-[10px] bg-surface px-3.5 py-3 text-left",
                    on ? "border-2 border-brand shadow-[0_1px_0_var(--color-brand)]" : "border border-line hover:border-field-hover-border"
                  )}
                >
                  <span className="flex items-center gap-2 text-sm font-semibold text-ink">
                    <span aria-hidden className={cn("size-2 rounded-full", c.dot)} />
                    {c.label}
                  </span>
                  <span className="text-xl leading-tight font-bold text-ink tabular-nums">{c.count}</span>
                  <span className="text-xs text-ink-muted">{c.count === 1 ? "report" : "reports"}</span>
                </button>
              );
            })}
          </div>

          <FilterToolbar className="mb-3" active={!!term || !!group} onReset={() => setFilter({})}>
            <SearchFilter aria-label="Search reports" placeholder="Search reports" value={term} onChange={(e) => patch({ search: e.target.value })} />
          </FilterToolbar>

          {!shown.length ? (
            <EmptyState>No reports match.</EmptyState>
          ) : (
            <section aria-label="Reports" className="overflow-hidden rounded-card border border-glass-line bg-glass-card shadow-card backdrop-blur-[var(--blur-card)]">
              {groups.filter((g) => shown.some((r) => r.group === g)).map((g) => (
                <div key={g}>
                  <h2 className="border-b border-line-soft bg-surface-subtle px-4 py-2 text-2xs font-semibold tracking-wide text-ink-muted uppercase">
                    {g} <span className="ml-1 tabular-nums opacity-75">{shown.filter((r) => r.group === g).length}</span>
                  </h2>
                  <ul>
                    {shown.filter((r) => r.group === g).map((r) => (
                      <li key={r.id} className="border-b border-line-soft last:border-b-0">
                        <Link href={`/reports/${r.id}`} className="group flex items-center gap-3 px-4 py-3 hover:bg-table-row-hover">
                          <FileSpreadsheet className="size-5 shrink-0 text-brand" aria-hidden />
                          <span className="min-w-0 flex-1">
                            <span className="block font-semibold text-ink group-hover:underline">{r.title}</span>
                            <span className="block text-sm text-ink-muted">{r.description}</span>
                          </span>
                          {r.params.length ? (
                            <span className="hidden flex-wrap justify-end gap-1 md:flex" title="Report-specific filters">
                              {r.params.map((p) => (
                                <span key={p} className="rounded-full bg-chip-bg px-2 py-px text-2xs font-semibold text-chip-fg">{paramLabel(p)}</span>
                              ))}
                            </span>
                          ) : null}
                          <ChevronRight className="size-4 shrink-0 text-ink-muted" aria-hidden />
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </section>
          )}
        </>
      )}
    </PageShell>
  );
}
