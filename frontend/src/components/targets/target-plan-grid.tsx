"use client";

import Link from "next/link";
import { Pencil } from "lucide-react";

import { GatedButton } from "@/components/forms/gated-button";
import { SortTh, TD } from "@/components/shared/glass-kit";
import type { Period } from "@/lib/api/config";
import { opportunitiesHref } from "@/lib/api/opportunities";
import type { PlanQuarter, PlanRow, TargetDimension, TargetType } from "@/lib/api/targets";
import { formatMoney, formatPct } from "@/lib/money";
import { cn } from "@/lib/utils";


/** Opportunity list of the Closed Won bookings behind a value's achievement under the target type's measure: one
 *  quarter ("Q2"), one FY month ("M5") or, with null, the whole FY. */
export function achievementHref(
  targetType: TargetType,
  fyId: string,
  part: string | null,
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
  return opportunitiesHref({
    state: "won",
    booked_period: part ? `${fyId}|${part}` : fyId,
    measure: targetType,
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

/** The design's attainment colours: green from 90%, amber from 50%, red below. */
export function pctTone(pct: number | null) {
  if (pct === null) return "text-ink-muted";
  return pct >= 90 ? "text-success-strong" : pct >= 50 ? "text-warning" : "text-danger";
}

function Cell({ cell, href, started }: { cell: PlanQuarter; href: string; started: boolean }) {
  const won = (
    <Link href={href} className="hover:underline" title={`${cell.won_count} won`}>
      {formatMoney(cell.achievement_usd)} won
    </Link>
  );
  if (cell.target_value === null) {
    return (
      <>
        <b className="block font-medium text-ink-muted">—</b>
        <small className="mt-0.5 block truncate text-xs text-ink-muted">{cell.achievement_usd ? won : "No target"}</small>
      </>
    );
  }
  return (
    <>
      <b className="block font-medium text-ink tabular-nums">{formatMoney(cell.target_value, cell.currency ?? undefined)}</b>
      <small className="mt-0.5 block truncate text-xs text-ink-muted tabular-nums">
        {!started && !cell.achievement_usd ? (
          "Not started"
        ) : (
          <>
            {won}
            {cell.achievement_pct !== null ? (
              <>
                {" · "}
                <span className={cn("font-semibold", pctTone(cell.achievement_pct))}>{formatPct(cell.achievement_pct)}</span>
              </>
            ) : null}
          </>
        )}
      </small>
    </>
  );
}

/** The plan grid (UX blue-glass redesign, targets.html): fixed layout, 64px rows, one row per dimension value with
 *  each quarter's target (the sum of its months; months are planned in the row drawer) and what it has won (current
 *  quarter shaded), the annual target, achieved, % and Edit.
 *  The value's name opens the row drawer read-only; Edit opens it to plan. */
export function TargetPlanGrid({
  targetType,
  rows,
  quarters,
  fyId,
  dimension,
  classificationId,
  valueHeader,
  onOpen,
}: {
  targetType: TargetType;
  rows: PlanRow[];
  quarters: Period[];
  fyId: string;
  dimension: TargetDimension;
  classificationId?: string;
  valueHeader: string;
  onOpen: (row: PlanRow, edit: boolean) => void;
}) {
  const current = quarters.findIndex((q) => quarterState(q).current);
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[980px] table-fixed border-collapse text-sm">
        <colgroup>
          <col className="w-[16%]" />
          {quarters.map((q) => (
            <col key={q.key} className="w-[13.5%]" />
          ))}
          <col className="w-[11%]" />
          <col className="w-[9%]" />
          <col className="w-[5%]" />
          <col className="w-[5%]" />
        </colgroup>
        <thead className="border-b border-line">
          <tr>
            <SortTh label={valueHeader} />
            {quarters.map((q, i) => (
              <th key={q.key} className="px-2.5 py-2.5 text-left text-xs font-medium whitespace-nowrap text-ink-muted">
                Q{i + 1}
                {i === current ? <span className="font-normal"> · now</span> : null}
              </th>
            ))}
            <SortTh label="Annual target" right />
            <SortTh label="Achieved" right />
            <SortTh label="%" right />
            <th aria-label="Edit" />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.value_id} className="last:[&>td]:border-b-0 hover:[&>td]:bg-brand-wash/70">
              <td className={cn(TD, "h-16 py-2.5")}>
                <button type="button" onClick={() => onOpen(r, false)} title={r.label} className="block max-w-full truncate text-left font-medium text-ink hover:text-link">
                  {r.label}
                </button>
                {r.sub || !r.is_active ? (
                  <div className="mt-0.5 truncate text-xs text-ink-muted">
                    {r.sub}
                    {!r.is_active ? <span className="text-warning">{r.sub ? " · " : ""}Inactive</span> : null}
                  </div>
                ) : null}
              </td>
              {r.quarters.map((c) => (
                <td key={c.quarter} className={cn(TD, "h-16 py-2.5 pr-1.5", c.quarter - 1 === current && "bg-surface-subtle")}>
                  <Cell
                    cell={c}
                    href={achievementHref(targetType, fyId, `Q${c.quarter}`, dimension, r.value_id, classificationId)}
                    started={quarterState(quarters[c.quarter - 1]).started}
                  />
                </td>
              ))}
              <td className={cn(TD, "h-16 py-2.5 text-right tabular-nums")}>
                {r.annual_target_usd === null ? <b className="font-medium text-ink-muted">No target</b> : <b className="font-medium text-ink">{formatMoney(r.annual_target_usd)}</b>}
              </td>
              <td className={cn(TD, "h-16 py-2.5 text-right tabular-nums text-ink-body")}>
                <Link href={achievementHref(targetType, fyId, null, dimension, r.value_id, classificationId)} className="hover:underline">
                  {formatMoney(r.annual_achievement_usd)}
                </Link>
              </td>
              <td className={cn(TD, "h-16 py-2.5 text-right font-semibold tabular-nums", pctTone(r.achievement_pct))}>
                {r.achievement_pct === null ? "—" : formatPct(r.achievement_pct)}
              </td>
              <td className={cn(TD, "h-16 py-2.5 text-right")}>
                <GatedButton
                  variant="outline"
                  size="icon"
                  reason={r.can_edit ? null : "Your role cannot plan this target."}
                  onClick={() => onOpen(r, true)}
                  aria-label={`Edit targets for ${r.label}`}
                  title="Edit targets"
                >
                  <Pencil className="size-4" />
                </GatedButton>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
