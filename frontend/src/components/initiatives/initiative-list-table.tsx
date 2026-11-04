"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Pencil } from "lucide-react";

import { GatedButton } from "@/components/forms/gated-button";
import { StatusBadge } from "@/components/forms/status-badge";
import { FunnelCodeBadge, MainStatusBadge } from "@/components/shared/stage-badges";
import { todayIso, useConfig } from "@/lib/api/config";
import type { Initiative } from "@/lib/api/initiatives";
import { formatDayMonYear } from "@/lib/format-date";
import { REPORTING_CURRENCY, formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { initiativeActionReasons } from "./initiative-actions";
import { journeyStages } from "./initiative-list-model";

// Sales Initiative list table (redesign 2026-11): one stage column (status, sub-stage,
// funnel code, a progress bar over every sub-stage, days in stage) and a Next step column.

export function InitiativeListTable({ items }: { items: Initiative[] }) {
  const router = useRouter();
  const cfg = useConfig().data;
  const journey = journeyStages(cfg);
  const today = todayIso();
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1100px] text-[13px]">
        <thead>
          <tr className="bg-surface-subtle text-left text-[11px] tracking-wide text-ink-muted uppercase">
            <th className="py-2.5 pr-3 pl-4 font-semibold">Initiative</th>
            <th className="px-3 py-2.5 font-semibold">Stage</th>
            <th className="px-3 py-2.5 font-semibold">Owner</th>
            <th className="px-3 py-2.5 text-right font-semibold">Value</th>
            <th className="px-3 py-2.5 text-right font-semibold">Prob.</th>
            <th className="px-3 py-2.5 font-semibold">Close</th>
            <th className="py-2.5 pl-3 font-semibold">Next step</th>
            <th className="py-2.5 pr-4 pl-1 text-right font-semibold"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {items.map((si) => {
            const closed = si.stage_type !== "open";
            const overdue = !closed && !si.disposition && !!si.expected_close_date && si.expected_close_date < today;
            const overdueDays = overdue ? Math.round((Date.parse(today) - Date.parse(si.expected_close_date!)) / 86_400_000) : 0;
            return (
              <tr key={si.id} className="border-t border-line-soft align-top hover:bg-table-row-hover">
                <td className="min-w-[240px] py-2.5 pr-3 pl-4">
                  <Link href={`/initiatives/${si.id}`} className="font-semibold text-ink hover:underline">
                    {si.name}
                  </Link>
                  <div className="text-xs text-ink-muted">
                    <span className="font-mono text-[11px]">{si.code}</span> · {si.account_name}
                  </div>
                  {si.on_hold || si.disposition ? (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {si.on_hold ? <StatusBadge value="On Hold" /> : null}
                      {si.disposition ? <StatusBadge value={si.disposition} /> : null}
                    </div>
                  ) : null}
                </td>
                <td className="min-w-[210px] px-3 py-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <MainStatusBadge status={si.main_status} stageType={si.stage_type} />
                    {/* Closed: the Won / Lost label says it all, except for an extension (L0-X). */}
                    {!closed || si.funnel_code === "L0-X" ? <span className="font-medium text-ink">{si.sub_stage_name}</span> : null}
                    {!closed ? <FunnelCodeBadge code={si.funnel_code} /> : null}
                  </div>
                  <StageProgress si={si} journey={journey} />
                  <div className="mt-0.5 text-xs text-ink-muted tabular-nums">
                    {closed ? `Closed ${si.actual_close_date ? formatDayMonYear(si.actual_close_date) : ""}` : `${si.days_in_stage} ${si.days_in_stage === 1 ? "day" : "days"} in stage`}
                  </div>
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap text-ink">
                  {si.owner_name}
                  <div className="text-xs text-ink-muted">{si.sales_team_name || "No team"}</div>
                </td>
                <td className="px-3 py-2.5 text-right whitespace-nowrap tabular-nums">
                  <span className="font-semibold text-ink">{formatMoney(si.estimated_value_usd)}</span>
                  {si.currency !== REPORTING_CURRENCY ? <div className="text-xs text-ink-muted">{formatMoney(si.estimated_value, si.currency)}</div> : null}
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">{si.probability}%</td>
                <td className="px-3 py-2.5 whitespace-nowrap tabular-nums">
                  {closed ? (
                    <span className="text-ink-muted">—</span>
                  ) : si.expected_close_date ? (
                    <>
                      <span className={overdue ? "font-semibold text-danger" : "text-ink"}>{formatDayMonYear(si.expected_close_date)}</span>
                      {overdue ? <div className="text-xs text-danger">Overdue by {overdueDays} {overdueDays === 1 ? "day" : "days"}</div> : null}
                    </>
                  ) : (
                    <span className="text-ink-muted">Not set</span>
                  )}
                </td>
                <td className="min-w-[180px] py-2.5 pl-3">
                  {si.next_step ? (
                    <span className="text-ink">{si.next_step}</span>
                  ) : closed || si.disposition ? (
                    <span className="text-ink-muted">—</span>
                  ) : (
                    <span className="font-semibold text-warning">No next step</span>
                  )}
                  {si.next_follow_up_date && !closed ? <div className="text-xs text-ink-muted tabular-nums">Follow-up {formatDayMonYear(si.next_follow_up_date)}</div> : null}
                </td>
                <td className="py-2 pr-4 pl-1 text-right">
                  {/* Quick action: the same rules as the detail page's Edit (closed, discontinued, view-only). */}
                  <GatedButton
                    reason={initiativeActionReasons(si).edit}
                    variant="ghost"
                    size="icon"
                    aria-label={`Edit ${si.name}`}
                    title={`Edit ${si.name}`}
                    onClick={() => router.push(`/initiatives/${si.id}/edit`)}
                  >
                    <Pencil className="size-4" />
                  </GatedButton>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** One cell per sub-stage of the whole journey; passed cells tinted, the current one
 *  solid, all green once won and orange once lost. A small gap between Main Statuses. */
function StageProgress({ si, journey }: { si: Initiative; journey: ReturnType<typeof journeyStages> }) {
  if (!journey.length) return null;
  const index = journey.findIndex((s) => s.id === si.sub_stage_id);
  const label = index >= 0 ? `Stage ${index + 1} of ${journey.length}` : si.sub_stage_name;
  return (
    <div role="img" aria-label={label} title={label} className="mt-1.5 flex max-w-[190px] gap-0.5">
      {journey.map((s, i) => {
        const tone =
          si.stage_type === "won"
            ? "bg-success-strong"
            : si.stage_type === "lost"
              ? "bg-lost"
              : i === index
                ? "bg-stage-current"
                : index >= 0 && i < index
                  ? "bg-stage-progress"
                  : "bg-line";
        const newStatus = i > 0 && journey[i - 1].main_status !== s.main_status;
        return <span key={s.id} className={cn("h-1.5 flex-1 rounded-sm", newStatus && "ml-1", tone)} />;
      })}
    </div>
  );
}
