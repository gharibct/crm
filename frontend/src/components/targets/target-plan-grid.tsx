"use client";

import Link from "next/link";
import { Pencil } from "lucide-react";

import { attainmentTone } from "@/components/dashboard/shared/parts";
import { Button } from "@/components/ui/button";
import type { Period } from "@/lib/api/config";
import { initiativesHref } from "@/lib/api/initiatives";
import type { PlanCell, PlanRow, TargetDimension } from "@/lib/api/targets";
import { formatMoney, formatPct } from "@/lib/money";
import { cn } from "@/lib/utils";

const TH = "px-3 py-2.5 font-bold";

/** Sales Initiative list of the Closed Won bookings behind a value's achievement (one quarter or the FY). */
export function achievementHref(
  fyId: string,
  quarter: number | null,
  dimension: TargetDimension,
  valueId: string,
  classificationId?: string,
) {
  const dim: Record<string, string> =
    dimension === "geography"
      ? { geography_id: valueId }
      : dimension === "region"
        ? { region_id: valueId }
        : dimension === "salesperson"
          ? { owner_id: valueId }
          : { cls: `${classificationId}:${valueId}` };
  return initiativesHref({
    state: "won",
    closed_period: quarter ? `${fyId}|Q${quarter}` : fyId,
    ...dim,
  });
}

export function quarterState(
  q: Period | undefined,
  today = new Date().toISOString().slice(0, 10),
) {
  return {
    started: !!q && q.start <= today,
    current: !!q && q.start <= today && today <= q.end,
  };
}

function Cell({
  cell,
  href,
  started,
  current,
}: {
  cell: PlanCell;
  href: string;
  started: boolean;
  current: boolean;
}) {
  const ratio =
    cell.achievement_pct === null ? null : cell.achievement_pct / 100;
  return (
    <>
      <div
        className={cn(
          "font-semibold tabular-nums",
          cell.target_value === null ? "text-ink-muted" : "text-ink",
        )}
      >
        {cell.target_value === null
          ? "—"
          : formatMoney(cell.target_value, cell.currency ?? undefined)}
      </div>
      {!started && !cell.achievement_usd ? (
        <div className="mt-0.5 text-[11px] text-ink-muted">Not started</div>
      ) : (
        <div className="mt-0.5 flex items-baseline gap-1.5 text-[11px] tabular-nums">
          <Link
            href={href}
            className="text-ink-muted hover:underline"
            title={`${cell.won_count} won`}
          >
            {formatMoney(cell.achievement_usd)} achieved
          </Link>
          {ratio !== null ? (
            <span
              className={cn(
                "font-semibold",
                attainmentTone(ratio, current ? 0 : 0.9),
              )}
            >
              {formatPct(cell.achievement_pct)}
              {current ? " so far" : ""}
            </span>
          ) : null}
        </div>
      )}
    </>
  );
}

/** The plan grid (read-only): one row per dimension value, each quarter's target with that value's bookings
 *  under it, the annual totals, and Edit, which opens the row drawer. */
export function TargetPlanGrid({
  rows,
  quarters,
  fyId,
  dimension,
  classificationId,
  valueHeader,
  onOpen,
}: {
  rows: PlanRow[];
  quarters: Period[];
  fyId: string;
  dimension: TargetDimension;
  classificationId?: string;
  valueHeader: string;
  onOpen: (row: PlanRow, edit: boolean) => void;
}) {
  return (
    <div className="overflow-x-auto rounded-xl border border-line bg-surface">
      <table className="w-full min-w-[1040px] border-collapse text-[13px]">
        <thead>
          <tr className="border-b border-table-head-border bg-table-head-bg text-left text-[11px] tracking-wide text-table-head-fg uppercase">
            <th className={cn(TH, "pl-5")}>{valueHeader}</th>
            {quarters.map((q, i) => (
              <th key={q.key} className={TH}>
                Q{i + 1}
                {quarterState(q).current ? " · now" : ""}
              </th>
            ))}
            <th className={cn(TH, "text-right")}>Annual target</th>
            <th className={cn(TH, "text-right")}>Achieved</th>
            <th className={cn(TH, "text-right")}>%</th>
            <th className={cn(TH, "pr-5")}>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.value_id}
              className="border-t border-table-divider align-top text-ink hover:bg-table-row-hover"
            >
              <td className="py-3 pr-3 pl-5">
                <button
                  type="button"
                  onClick={() => onOpen(r, false)}
                  className="text-left font-semibold text-link hover:underline"
                >
                  {r.label}
                </button>
                {r.sub ? (
                  <div className="text-xs text-ink-muted">{r.sub}</div>
                ) : null}
                {!r.is_active ? (
                  <div className="text-xs text-warning">Inactive</div>
                ) : null}
              </td>
              {r.quarters.map((c) => (
                <td key={c.quarter} className="px-3 py-3">
                  <Cell
                    cell={c}
                    href={achievementHref(
                      fyId,
                      c.quarter,
                      dimension,
                      r.value_id,
                      classificationId,
                    )}
                    {...quarterState(quarters[c.quarter - 1])}
                  />
                </td>
              ))}
              <td className="px-3 py-3 text-right font-semibold tabular-nums">
                {r.annual_target_usd === null ? (
                  <span className="text-ink-muted">—</span>
                ) : (
                  formatMoney(r.annual_target_usd)
                )}
              </td>
              <td className="px-3 py-3 text-right tabular-nums">
                <Link
                  href={achievementHref(
                    fyId,
                    null,
                    dimension,
                    r.value_id,
                    classificationId,
                  )}
                  className="hover:underline"
                >
                  {formatMoney(r.annual_achievement_usd)}
                </Link>
              </td>
              <td
                className={cn(
                  "px-3 py-3 text-right font-bold tabular-nums",
                  attainmentTone(
                    r.achievement_pct === null ? null : r.achievement_pct / 100,
                    0,
                  ),
                )}
              >
                {formatPct(r.achievement_pct)}
              </td>
              <td className="py-2 pr-5 pl-3 text-right">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!r.can_edit}
                  title={
                    r.can_edit
                      ? `Edit ${r.label} targets`
                      : "Your role cannot plan this target."
                  }
                  onClick={() => onOpen(r, true)}
                >
                  <Pencil className="size-3.5" /> Edit
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
