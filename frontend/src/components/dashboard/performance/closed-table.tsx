"use client";

import Link from "next/link";

import { EmptyState } from "@/components/forms/empty-state";
import { PaginationBar } from "@/components/forms/pagination-bar";
import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { useFitPageSize } from "@/hooks/use-fit-page-size";
import type { UrlFilter } from "@/hooks/use-url-filter";
import { usePerformanceClosed, type ClosedOutcome } from "@/lib/api/analytics";
import { initiativesHref } from "@/lib/api/initiatives";
import { formatDayMonYear } from "@/lib/format-date";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

export const CLOSED_LIST_ID = "performance-closed";
const TH = "px-3 py-2.5 font-bold";

const OUTCOMES: [ClosedOutcome | "", string][] = [
  ["", "All"],
  ["won", "Won"],
  ["lost", "Lost"],
];

/** The closed records behind every figure on the page, newest first; paged on the server. */
export function ClosedTable({
  filter,
  outcome,
  lossReasonId,
  skip,
  periodLabel,
  closedDrill,
  onOutcome,
  onPage,
}: {
  filter: UrlFilter;
  outcome?: ClosedOutcome;
  lossReasonId?: string;
  skip: number;
  periodLabel: string;
  closedDrill: Record<string, string>; // initiative-list query for this period's closures
  onOutcome: (o: ClosedOutcome | "") => void;
  onPage: (skip: number) => void;
}) {
  const PAGE_SIZE = useFitPageSize(58);
  const q = usePerformanceClosed(filter, {
    outcome,
    loss_reason_id: lossReasonId,
    skip,
    limit: PAGE_SIZE,
  });
  const page = q.data;

  return (
    <section
      id={CLOSED_LIST_ID}
      aria-label="Closed opportunities"
      className="min-w-0 rounded-xl border border-line bg-surface pt-5 pb-2"
    >
      <div className="flex flex-wrap items-end justify-between gap-3 px-6 pb-3">
        <div>
          <h2 className="text-base font-semibold text-ink">
            Closed opportunities{" "}
            {page ? (
              <span className="font-medium text-ink-muted tabular-nums">
                ({page.total})
              </span>
            ) : null}
          </h2>
          <p className="text-[13px] text-ink-muted">
            The records behind every number above · {periodLabel}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Link
            href={initiativesHref({
              ...closedDrill,
              state: outcome ?? "closed",
              loss_reason_id: lossReasonId ?? "",
            })}
            className="text-[13px] font-semibold text-link hover:underline"
          >
            Open in Sales Initiatives
          </Link>
          <div role="group" aria-label="Outcome" className="flex gap-1">
            {OUTCOMES.map(([key, label]) => (
              <button
                key={key || "all"}
                type="button"
                aria-pressed={(outcome ?? "") === key}
                onClick={() => onOutcome(key)}
                className={cn(
                  "h-8 rounded-md border px-2.5 text-xs",
                  (outcome ?? "") === key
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
          <EmptyState>No closed opportunities match these filters.</EmptyState>
        </div>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] border-collapse text-[13px]">
              <thead>
                <tr className="border-b border-table-head-border bg-table-head-bg text-left text-[11px] tracking-wide text-table-head-fg uppercase">
                  <th className={cn(TH, "pl-6")}>Opportunity</th>
                  <th className={TH}>Owner / Team</th>
                  <th className={TH}>Outcome</th>
                  <th className={TH}>Loss reason</th>
                  <th className={cn(TH, "text-right")}>Value</th>
                  <th className={cn(TH, "pr-6")}>Closed</th>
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
                      <span
                        className={cn(
                          "inline-block rounded-full px-2 py-0.5 text-xs font-semibold",
                          r.outcome === "won"
                            ? "bg-success-soft text-success"
                            : "bg-danger-soft text-danger",
                        )}
                      >
                        {r.outcome === "won" ? "Won" : "Lost"}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      {r.loss_reason ?? (
                        <span className="text-ink-muted">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold tabular-nums">
                      {formatMoney(r.value)}
                    </td>
                    <td className="py-2.5 pr-6 pl-3 tabular-nums">
                      {r.actual_close_date
                        ? formatDayMonYear(r.actual_close_date)
                        : "—"}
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
