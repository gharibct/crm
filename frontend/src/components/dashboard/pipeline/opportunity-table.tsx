"use client";

import Link from "next/link";

import { EmptyState } from "@/components/forms/empty-state";
import { PaginationBar } from "@/components/forms/pagination-bar";
import { LoadingState, StageBadge } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { useFitPageSize } from "@/hooks/use-fit-page-size";
import type { UrlFilter } from "@/hooks/use-url-filter";
import {
  usePipelineOpportunities,
  type ForecastCategory,
  type PipelineSort,
} from "@/lib/api/analytics";
import { initiativesHref } from "@/lib/api/initiatives";
import { formatDayMonYear } from "@/lib/format-date";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { STALE_STAGE_DAYS } from "./attention-card";


const SORTS: [PipelineSort, string][] = [
  ["value", "Value"],
  ["close", "Close date"],
  ["days", "Days in stage"],
];

const CATEGORY_PILL: Record<ForecastCategory, string> = {
  Commit: "bg-forecast-commit-soft text-forecast-commit-fg",
  "Best case": "bg-forecast-best-soft text-forecast-best-fg",
  Pipeline: "bg-slate-100 text-slate-700",
};

const TH = "px-3 py-2.5 font-bold";

/** The open opportunities behind the dashboard, narrowed by the picked stage / ageing bucket /
 *  needs-attention flag; sorted and paged on the server. */
export function OpportunityTable({
  filter,
  subStageId,
  ageing,
  attention,
  longOpen,
  sort,
  skip,
  description,
  listDrill,
  onSort,
  onPage,
}: {
  filter: UrlFilter;
  subStageId?: string;
  ageing?: string;
  attention: boolean;
  longOpen: boolean;
  sort: PipelineSort;
  skip: number;
  description: string;
  listDrill: Record<string, string>;
  onSort: (sort: PipelineSort) => void;
  onPage: (skip: number) => void;
}) {
  const PAGE_SIZE = useFitPageSize(58);
  const q = usePipelineOpportunities(filter, {
    sub_stage_id: subStageId,
    ageing,
    attention,
    long_open: longOpen,
    sort,
    skip,
    limit: PAGE_SIZE,
  });
  const page = q.data;

  return (
    <section
      id="pipeline-opps"
      aria-label="Open opportunities"
      className="min-w-0 rounded-xl border border-line bg-surface pt-5 pb-2"
    >
      <div className="flex flex-wrap items-end justify-between gap-3 px-6 pb-3">
        <div>
          <h2 className="text-base font-semibold text-ink">
            Open opportunities{" "}
            {page ? (
              <span className="font-medium text-ink-muted tabular-nums">
                ({page.total})
              </span>
            ) : null}
          </h2>
          <p className="text-[13px] text-ink-muted">{description}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {/* The Sales Initiative list applies the same attention and open-over-90-days rules. */}
          <Link
            href={initiativesHref({
              ...listDrill,
              sub_stage_id: subStageId ?? "",
              ageing: ageing ?? "",
              attention: attention ? "true" : "",
              long_open: longOpen ? "true" : "",
            })}
            className="text-[13px] font-semibold text-link hover:underline"
          >
            Open in Sales Initiatives
          </Link>
          <div
            role="group"
            aria-label="Sort by"
            className="flex items-center gap-1 text-xs text-ink-muted"
          >
            Sort
            {SORTS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={sort === key}
                onClick={() => onSort(key)}
                className={cn(
                  "h-8 rounded-md border px-2.5 text-xs",
                  sort === key
                    ? "border-brand bg-chip-bg font-semibold text-forecast-commit-fg"
                    : "border-line bg-surface font-medium text-slate-700 hover:border-field-border",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {q.isLoading ? (
        <LoadingState />
      ) : q.isError ? (
        <div className="px-6 pb-4">
          <QueryErrorState error={q.error} onRetry={() => q.refetch()} />
        </div>
      ) : !page?.items.length ? (
        <div className="px-6 pb-4">
          <EmptyState>No open opportunities match these filters.</EmptyState>
        </div>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] border-collapse text-[13px]">
              <thead>
                <tr className="border-b border-table-head-border bg-table-head-bg text-left text-[11px] tracking-wide text-table-head-fg uppercase">
                  <th className={cn(TH, "pl-6")}>Opportunity</th>
                  <th className={TH}>Owner / Team</th>
                  <th className={TH}>Stage</th>
                  <th className={TH}>Forecast</th>
                  <th className={cn(TH, "text-right")}>Value</th>
                  <th className={cn(TH, "text-right")}>Prob.</th>
                  <th className={cn(TH, "text-right")}>Weighted</th>
                  <th className={TH}>Expected close</th>
                  <th className={cn(TH, "pr-6 text-right")}>Days in stage</th>
                </tr>
              </thead>
              <tbody>
                {page.items.map((r) => (
                  <tr
                    key={r.id}
                    className="border-t border-table-divider text-ink hover:bg-table-row-hover"
                  >
                    <td className="py-2.5 pr-3 pl-6">
                      <Link
                        href={`/initiatives/${r.id}`}
                        className="font-semibold text-link hover:underline"
                      >
                        {r.name}
                      </Link>
                      <div className="text-xs text-ink-muted">
                        {r.account_name}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      {r.owner_name}
                      <div className="text-xs text-ink-muted">
                        {r.sales_team_name || "No team"}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <StageBadge
                        name={
                          r.funnel_code
                            ? `${r.funnel_code} · ${r.sub_stage_name}`
                            : r.sub_stage_name
                        }
                        color={r.stage_color ?? "var(--color-slate-400)"}
                      />
                    </td>
                    <td className="px-3 py-2.5">
                      {r.forecast_category ? (
                        <span
                          className={cn(
                            "inline-block rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap",
                            CATEGORY_PILL[r.forecast_category],
                          )}
                        >
                          {r.forecast_category}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold tabular-nums">
                      {formatMoney(r.value)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {r.probability}%
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {formatMoney(r.weighted)}
                    </td>
                    <td className="px-3 py-2.5 tabular-nums">
                      {r.expected_close_date ? (
                        <span
                          className={cn(
                            r.overdue_days !== null &&
                              "font-semibold text-danger",
                          )}
                        >
                          {formatDayMonYear(r.expected_close_date)}
                        </span>
                      ) : (
                        <span className="text-ink-muted">Not set</span>
                      )}
                      {r.overdue_days !== null ? (
                        <div className="text-xs text-danger">
                          {r.overdue_days} days overdue
                        </div>
                      ) : null}
                    </td>
                    <td className="py-2.5 pr-6 pl-3 text-right tabular-nums">
                      <span
                        className={cn(
                          r.days_in_stage > STALE_STAGE_DAYS &&
                            "font-bold text-warning",
                        )}
                      >
                        {r.days_in_stage}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="px-6">
            <PaginationBar
              skip={page.skip}
              limit={page.limit}
              total={page.total}
              onPageChange={onPage}
            />
          </div>
        </>
      )}
    </section>
  );
}
