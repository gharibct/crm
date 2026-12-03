"use client";

import { useRouter } from "next/navigation";

import { StatusBadge } from "@/components/forms/status-badge";
import { Person, ROW, SortTh, TD } from "@/components/shared/glass-kit";
import { FunnelCodeBadge, MainStatusBadge } from "@/components/shared/stage-badges";
import { todayIso, useConfig } from "@/lib/api/config";
import type { Opportunity } from "@/lib/api/opportunities";
import { formatDayMon, formatDayMonYear } from "@/lib/format-date";
import { REPORTING_CURRENCY, formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { journeyStages } from "./opportunity-list-model";

// Opportunity list table (UX blue-glass redesign, opportunities.html): seven fixed columns, two lines per
// row, sorting on the headers. The Stage column carries the status pill, sub-stage, funnel code, one dash per
// configured sub-stage (dark = now) and the days in stage.

/** Header key -> API sort (`-` = descending). Each column sorts one way, as in the design. */
export const LIST_SORTS = {
  name: "name",
  stage: "-stage",
  value: "-value",
  prob: "-probability",
  close: "expected_close",
  next: "follow_up",
} as const;
export type ListSortKey = keyof typeof LIST_SORTS;

const STALE_DAYS = 30; // mirrors backend opportunities.STALE_STAGE_DAYS (wording only)

export function OpportunityListTable({
  items,
  sort,
  onSort,
}: {
  items: Opportunity[];
  sort: string;
  onSort: (sort: string) => void;
}) {
  const router = useRouter();
  const cfg = useConfig().data;
  const journey = journeyStages(cfg);
  const today = todayIso();
  const th = (label: string, key?: ListSortKey, extra: { right?: boolean; tip?: string } = {}) =>
    key ? (
      <SortTh
        label={label}
        active={sort === LIST_SORTS[key]}
        dir={LIST_SORTS[key].startsWith("-") ? "desc" : "asc"}
        onSort={() => onSort(LIST_SORTS[key])}
        right={extra.right}
      />
    ) : (
      <SortTh label={label} right={extra.right} tip={extra.tip} />
    );

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1040px] table-fixed border-collapse text-sm">
        <colgroup>
          <col className="w-[21%]" />
          <col className="w-[25%]" />
          <col className="w-[14%]" />
          <col className="w-[10%]" />
          <col className="w-[6%]" />
          <col className="w-[9%]" />
          <col className="w-[15%]" />
        </colgroup>
        <thead className="border-b border-line">
          <tr>
            {th("Opportunity", "name")}
            <SortTh
              label="Stage"
              active={sort === LIST_SORTS.stage}
              dir="desc"
              onSort={() => onSort(LIST_SORTS.stage)}
            />
            {th("Owner / team")}
            {th("Value", "value", { right: true })}
            {th("Prob.", "prob", { right: true })}
            {th("Close", "close")}
            {th("Next step", "next")}
          </tr>
        </thead>
        <tbody>
          {items.map((si) => {
            const closed = si.stage_type !== "open";
            const passed = !closed && !!si.expected_close_date && si.expected_close_date < today;
            const late = !closed && !!si.next_follow_up_date && si.next_follow_up_date < today;
            const open = () => router.push(`/opportunities/${si.id}`);
            return (
              <tr key={si.id} tabIndex={0} onClick={open} onKeyDown={(e) => e.key === "Enter" && open()} className={ROW}>
                <td className={cn(TD, "h-16 py-2.5")}>
                  <div className="truncate font-medium text-ink" title={si.name}>
                    {si.name}
                  </div>
                  <div className="mt-0.5 truncate text-xs text-ink-muted">
                    {si.code} · {si.account_name}
                  </div>
                  {si.on_hold ? (
                    <div className="mt-1 flex flex-wrap gap-1">
                      <StatusBadge value="On Hold" />
                    </div>
                  ) : null}
                </td>
                <td className={cn(TD, "h-16 py-2.5")}>
                  <div className="flex min-w-0 items-center gap-[7px]">
                    <MainStatusBadge status="Opportunity" stageType={si.stage_type} />
                    {closed ? (
                      <span className="truncate text-ink-muted">{si.stage_type === "won" ? `Closed won${si.funnel_code ? ` · ${si.funnel_code}` : ""}` : "Closed lost"}</span>
                    ) : (
                      <>
                        <span className="truncate text-ink-body">{si.sub_stage_name}</span>
                        <FunnelCodeBadge code={si.funnel_code} />
                      </>
                    )}
                  </div>
                  {closed ? (
                    <div className="mt-0.5 truncate text-xs text-ink-muted">
                      {si.stage_type === "lost" ? si.loss_reason || "No loss reason" : "Booked"}
                      {si.actual_close_date ? ` · ${formatDayMonYear(si.actual_close_date)}` : ""}
                    </div>
                  ) : (
                    <>
                      <StageDashes si={si} journey={journey} />
                      <div className={cn("mt-1 text-xs tabular-nums", si.days_in_stage > STALE_DAYS ? "font-medium text-danger" : "text-ink-muted")}>
                        {si.days_in_stage} {si.days_in_stage === 1 ? "day" : "days"} in stage
                      </div>
                    </>
                  )}
                </td>
                <td className={cn(TD, "h-16 py-2.5")}>
                  <Person name={si.owner_name} sub={si.manager_name || "No reporting manager"} />
                </td>
                <td className={cn(TD, "h-16 py-2.5 text-right tabular-nums")}>
                  <div className="font-semibold text-ink">{formatMoney(si.estimated_value_usd)}</div>
                  {si.currency !== REPORTING_CURRENCY ? <div className="mt-0.5 text-xs text-ink-muted">{formatMoney(si.estimated_value, si.currency)}</div> : null}
                </td>
                <td className={cn(TD, "h-16 py-2.5 text-right tabular-nums")}>{si.probability}%</td>
                <td className={cn(TD, "h-16 py-2.5 tabular-nums")}>
                  {closed ? (
                    <span className="text-ink-muted">{si.actual_close_date ? formatDayMonYear(si.actual_close_date) : "—"}</span>
                  ) : si.expected_close_date ? (
                    <span className={cn(passed && "font-medium text-danger")}>{formatDayMonYear(si.expected_close_date)}</span>
                  ) : (
                    <span className="text-ink-muted">Not set</span>
                  )}
                </td>
                <td className={cn(TD, "h-16 py-2.5")}>
                  {closed ? (
                    <span className="text-ink-muted">—</span>
                  ) : si.next_step ? (
                    <>
                      <div className="truncate text-ink-body" title={si.next_step}>
                        {si.next_step}
                      </div>
                      {si.next_follow_up_date ? (
                        <div className={cn("mt-0.5 truncate text-xs", late ? "text-danger" : "text-ink-muted")}>
                          {late ? "Overdue" : "Follow-up"} {formatDayMon(si.next_follow_up_date)}
                        </div>
                      ) : null}
                    </>
                  ) : (
                    <span className="text-danger">No next step</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** One dash per open Opportunity sub-stage: passed = gray, now = dark, ahead = track. */
function StageDashes({ si, journey }: { si: Opportunity; journey: ReturnType<typeof journeyStages> }) {
  const steps = journey.filter((s) => s.stage_type === "open" && s.main_status === "Opportunity");
  if (!steps.length) return null;
  const index = steps.findIndex((s) => s.id === si.sub_stage_id);
  const next = index >= 0 ? steps[index + 1] : undefined;
  const label = index >= 0 ? `Lifecycle step ${index + 1} of ${steps.length}: ${si.sub_stage_name}${next ? ` · next ${next.name}` : ""}` : si.sub_stage_name;
  return (
    <div role="img" aria-label={label} title={label} className="flex w-max cursor-help gap-0.5 pt-1.5 pb-0.5">
      {steps.map((s, i) => {
        const newStatus = i > 0 && steps[i - 1].main_status !== s.main_status;
        return (
          <i
            key={s.id}
            className={cn(
              "h-1 w-2 rounded-2xs",
              i === index ? "bg-ink" : index >= 0 && i < index ? "bg-chart-step" : "bg-bar-track",
              newStatus && "ml-[3px]",
            )}
          />
        );
      })}
    </div>
  );
}
