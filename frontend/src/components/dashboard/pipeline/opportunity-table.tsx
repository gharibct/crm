"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight } from "lucide-react";

import { ExportButton } from "@/components/forms/export-button";
import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import type { UrlFilter } from "@/hooks/use-url-filter";
import { fetchAllPipelineOpportunities, usePipelineOpportunities, type AttentionFlag, type DealRow, type PipelineSort } from "@/lib/api/analytics";
import { opportunitiesHref } from "@/lib/api/opportunities";
import type { ExportColumn } from "@/lib/export";
import { formatDayMonYear } from "@/lib/format-date";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { Pager, PillTabs, Person, ROW, SortTh, TD } from "@/components/shared/glass-kit";
import { CATEGORY_SWATCH, CodePill, Empty, Swatch } from "./ui";

const PER_PAGE = 8;

export type TableTab = "all" | "attn" | "long";

// Wording mirrors backend opportunities.attention_flags (the server decides; this only labels).
export function flagText(flag: AttentionFlag, r: DealRow): [string, boolean] {
  switch (flag) {
    case "no_next_step":
      return ["No next step", true];
    case "past_close":
      return [`Close date passed${r.overdue_days ? ` ${r.overdue_days} days ago` : ""}`, true];
    case "stale_stage":
      return [`${r.days_in_stage} days in stage`, false];
    case "long_open":
      return [`Open ${r.days_open} days`, false];
  }
}

const EXPORT_COLUMNS: ExportColumn<DealRow>[] = [
  { header: "ID", value: (r) => r.code },
  { header: "Legacy ID", value: (r) => r.legacy_code },
  { header: "Opportunity", value: (r) => r.name },
  { header: "Account", value: (r) => r.account_name },
  { header: "Owner", value: (r) => r.owner_name },
  { header: "Reporting manager", value: (r) => r.manager_name },
  { header: "Stage", value: (r) => r.sub_stage_name },
  { header: "Funnel code", value: (r) => r.funnel_code },
  { header: "Forecast category", value: (r) => r.forecast_category },
  { header: "Value (USD)", value: (r) => r.value, money: true },
  { header: "Probability %", value: (r) => r.probability },
  { header: "Weighted (USD)", value: (r) => r.weighted, money: true },
  { header: "Expected close", value: (r) => r.expected_close_date },
  { header: "Days in stage", value: (r) => r.days_in_stage },
  { header: "Needs attention", value: (r) => r.attention_flags.map((f) => flagText(f, r)[0]).join("; ") },
];

const DEFAULT_DIR: Record<PipelineSort, "asc" | "desc"> = {
  name: "asc",
  value: "desc",
  weighted: "desc",
  close: "asc",
  days: "desc",
};

/** Zone 3: the records behind every number above. Tabs at the top of the card, sorting on the headers, two
 *  fixed lines per row (long text ends in an ellipsis), red for > 90 days in stage and passed close dates. */
export function OpportunityTable({
  filter,
  tab,
  counts,
  sort,
  skip,
  summary,
  tabDrill,
  stageProbability,
  onTab,
  onSort,
  onPage,
  onReset,
}: {
  filter: UrlFilter;
  tab: TableTab;
  counts: Record<TableTab, number>;
  sort: PipelineSort;
  skip: number;
  summary: string;
  tabDrill: Record<TableTab, Record<string, string>>;
  stageProbability: Record<string, number | null | undefined>;
  onTab: (t: TableTab) => void;
  onSort: (s: PipelineSort) => void;
  onPage: (skip: number) => void;
  onReset: () => void;
}) {
  const router = useRouter();
  const q = usePipelineOpportunities(filter, {
    attention: tab === "attn",
    long_open: tab === "long",
    sort,
    skip,
    limit: PER_PAGE,
  });
  const why = tab === "attn";
  const tabs: [TableTab, string][] = [
    ["all", "All open"],
    ["attn", "Needs attention"],
    ["long", "Open over 90 days"],
  ];

  return (
    <section
      id="opp-table"
      aria-labelledby="tb-h"
      className="col-span-full flex min-w-0 flex-col rounded-card border border-glass-line bg-glass-card pt-5 pb-4 shadow-card backdrop-blur-[var(--blur-card)] sm:pt-6"
    >
      <div className="mb-4 flex flex-wrap items-start gap-3 px-5 sm:px-6">
        <div className="min-w-0">
          <h2 id="tb-h" className="text-md font-semibold text-ink">
            Open opportunities
          </h2>
          <p className="mt-1 text-xs text-ink-muted">{summary} · select a row to open the record</p>
        </div>
        <ExportButton
          size="sm"
          className="ml-auto"
          title={`${tabs.find(([key]) => key === tab)?.[1] ?? "Open"} opportunities`}
          columns={EXPORT_COLUMNS}
          rows={() => fetchAllPipelineOpportunities(filter, { attention: tab === "attn", long_open: tab === "long", sort })}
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
        tabs={tabs.map(([key, label]) => ({ key, label, count: counts[key], hot: key !== "all" }))}
      />

      {q.isLoading ? (
        <LoadingState />
      ) : q.isError || !q.data ? (
        <QueryErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : q.data.items.length === 0 ? (
        tab === "all" ? (
          <Empty>
            No open opportunities match these filters.{" "}
            <button type="button" onClick={onReset} className="font-medium text-link hover:underline">
              Reset filters
            </button>
          </Empty>
        ) : (
          <Empty title="Nothing here">
            No open deals in the filters {tab === "attn" ? "need attention" : "have been open more than 90 days"}.
          </Empty>
        )
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] table-fixed border-collapse text-sm">
              <colgroup>
                <col className={why ? "w-[19%]" : "w-[22.5%]"} />
                {why ? <col className="w-[15%]" /> : null}
                <col className={why ? "w-[13%]" : "w-[15%]"} />
                <col className={why ? "w-[15%]" : "w-[19%]"} />
                <col className="w-[8.5%]" />
                <col className={why ? "w-[5%]" : "w-[6%]"} />
                <col className="w-[8.5%]" />
                <col className="w-[9%]" />
                <col className={why ? "w-[7.5%]" : "w-[11.5%]"} />
              </colgroup>
              <thead className="border-b border-line">
                <tr>
                  <SortTh label="Opportunity" active={sort === "name"} dir={DEFAULT_DIR.name} onSort={() => onSort("name")} />
                  {why ? <SortTh label="Why it needs attention" /> : null}
                  <SortTh label="Owner / team" />
                  <SortTh label="Stage · forecast" tip="Forecast category comes from the stage's funnel code: L1 = Commit, L2 = Best case, L3 = Pipeline." />
                  <SortTh label="Value" active={sort === "value"} dir={DEFAULT_DIR.value} onSort={() => onSort("value")} right />
                  <SortTh label="Prob." right />
                  <SortTh label="Weighted" active={sort === "weighted"} dir={DEFAULT_DIR.weighted} onSort={() => onSort("weighted")} right />
                  <SortTh label="Expected close" active={sort === "close"} dir={DEFAULT_DIR.close} onSort={() => onSort("close")} />
                  <SortTh label="Days in stage" active={sort === "days"} dir={DEFAULT_DIR.days} onSort={() => onSort("days")} right />
                </tr>
              </thead>
              <tbody>
                {q.data.items.map((r) => {
                  const passed = r.overdue_days != null;
                  const def = stageProbability[r.sub_stage_name];
                  const ovr = def != null && def !== r.probability;
                  const open = () => router.push(`/opportunities/${r.id}`);
                  const td = TD;
                  return (
                    <tr
                      key={r.id}
                      tabIndex={0}
                      onClick={open}
                      onKeyDown={(e) => e.key === "Enter" && open()}
                      className={ROW}
                    >
                      <td className={td}>
                        <div className="truncate font-medium text-ink" title={r.name}>
                          {r.name}
                        </div>
                        <div className="mt-0.5 truncate text-xs text-ink-muted">
                          {r.code} · {r.account_name}
                        </div>
                      </td>
                      {why ? (
                        <td className={td}>
                          <div className="flex flex-col gap-0.5 text-xs text-ink-muted">
                            {r.attention_flags.slice(0, 2).map((f, i) => {
                              const [txt, hot] = flagText(f, r);
                              return (
                                <span key={f} className={cn("truncate", hot && "text-danger")}>
                                  {txt}
                                  {i === 1 && r.attention_flags.length > 2 ? (
                                    <em className="not-italic text-ink-muted"> +{r.attention_flags.length - 2}</em>
                                  ) : null}
                                </span>
                              );
                            })}
                          </div>
                        </td>
                      ) : null}
                      <td className={td}>
                        <Person name={r.owner_name} sub={r.manager_name || "No reporting manager"} />
                      </td>
                      <td className={td}>
                        <div className="flex min-w-0 items-center gap-[7px]">
                          <CodePill code={r.funnel_code} />
                          <span className="truncate text-ink-body">{r.sub_stage_name}</span>
                        </div>
                        {r.forecast_category ? (
                          <div className="mt-0.5 flex items-center gap-1.5 text-xs text-ink-muted">
                            <Swatch className={cn("size-2", CATEGORY_SWATCH[r.forecast_category])} />
                            {r.forecast_category}
                          </div>
                        ) : null}
                      </td>
                      <td className={cn(td, "text-right font-semibold text-ink tabular-nums")}>{formatMoney(r.value)}</td>
                      <td
                        className={cn(td, "text-right tabular-nums", ovr && "text-forecast-commit")}
                        title={ovr ? `Overridden from the ${def}% stage default` : undefined}
                      >
                        {r.probability}%
                      </td>
                      <td className={cn(td, "text-right tabular-nums")}>{formatMoney(r.weighted)}</td>
                      <td className={cn(td, "tabular-nums")}>
                        {r.expected_close_date ? (
                          <>
                            <span className={cn(passed && "font-medium text-danger")}>{formatDayMonYear(r.expected_close_date)}</span>
                            {passed ? <div className="mt-0.5 text-xs text-danger">Passed</div> : null}
                          </>
                        ) : (
                          <span className="text-ink-muted">Not set</span>
                        )}
                      </td>
                      <td className={cn(td, "text-right tabular-nums", r.days_in_stage > 90 && "font-medium text-danger")}>
                        {r.days_in_stage}
                      </td>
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
