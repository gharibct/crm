"use client";

import * as React from "react";
import Link from "next/link";
import { AlertTriangle, ArrowRightLeft, GripVertical } from "lucide-react";

import { GatedButton } from "@/components/forms/gated-button";
import { StatusBadge } from "@/components/forms/status-badge";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { TopScrollX } from "@/components/shared/top-scroll-x";
import type { UrlFilter } from "@/hooks/use-url-filter";
import { MAIN_STATUSES, stagesOf, todayIso, useConfig, type ConfigBundle, type SubStage } from "@/lib/api/config";
import { useStageTotals, type Opportunity } from "@/lib/api/opportunities";
import { formatDayMonYear } from "@/lib/format-date";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { opportunityActionReasons } from "./opportunity-actions";
import { LifecycleDialog } from "./lifecycle-dialogs";

// Kanban view of the Opportunity list (redesign 2026-11): columns per stage group
// (L3, L2, L1, Won, Lost) or per sub-stage. Column counts and values come
// from the server (GET /opportunities/by-stage) so they cover every record, not only the
// cards loaded. Dropping a card on another column opens the existing Change stage dialog,
// pre-set to that column's first stage: the stage never changes silently, and the dialog
// keeps every transition rule (history, justification, qualification, loss reason).

export type BoardGrouping = "group" | "sub";

type Column = {
  key: string;
  label: string;
  sub: string;
  dot: string;
  stages: SubStage[];
  kind: "open" | "won" | "lost";
};

const range = (stages: SubStage[]) => (stages.length > 1 ? `${stages[0].name} → ${stages[stages.length - 1].name}` : stages[0]?.name ?? "");

function boardColumns(cfg: ConfigBundle | undefined, grouping: BoardGrouping): Column[] {
  const sorted = (xs: SubStage[]) => [...xs].sort((a, b) => a.sort_order - b.sort_order);
  const opp = sorted(stagesOf(cfg, "Opportunity"));
  const won = opp.filter((s) => s.stage_type === "won");
  const lost = opp.filter((s) => s.stage_type === "lost");
  const tail: Column[] = [
    { key: "won", label: "Closed won", sub: won.map((s) => s.funnel_code).filter(Boolean).join(" · "), dot: "bg-ink", stages: won, kind: "won" },
    { key: "lost", label: "Closed lost", sub: "Lost", dot: "bg-forecast-pipeline", stages: lost, kind: "lost" },
  ];
  if (grouping === "sub") {
    const dot = { Prospect: "bg-geo-low", Lead: "bg-forecast-best", Opportunity: "bg-forecast-commit" } as const;
    const open = MAIN_STATUSES.flatMap((m) =>
      sorted(stagesOf(cfg, m, { openOnly: true })).map((s): Column => ({
        key: s.id,
        label: s.name,
        sub: s.funnel_code ? `${m} · ${s.funnel_code}` : m,
        dot: dot[m],
        stages: [s],
        kind: "open",
      }))
    );
    return [...open, ...tail];
  }
  const oppOpen = opp.filter((s) => s.stage_type === "open");
  const byCode = (code: string) => oppOpen.filter((s) => (s.funnel_code ?? "L3") === code);
  const groups: Column[] = [
    { key: "l3", label: "Opportunity · L3", sub: range(byCode("L3")), dot: "bg-forecast-commit", stages: byCode("L3"), kind: "open" },
    { key: "l2", label: "Opportunity · L2", sub: range(byCode("L2")), dot: "bg-forecast-commit", stages: byCode("L2"), kind: "open" },
    { key: "l1", label: "Opportunity · L1", sub: range(byCode("L1")), dot: "bg-forecast-commit", stages: byCode("L1"), kind: "open" },
    ...tail,
  ];
  return groups.filter((c) => c.stages.length > 0);
}

/** Only the columns the current filters can contain (e.g. "All open" hides Won / Lost). */
function visibleColumns(columns: Column[], api: UrlFilter): Column[] {
  const state = api.state ?? "";
  return columns.filter((c) => {
    if (["open", "active", "on_hold"].includes(state) && c.kind !== "open") return false;
    if (state === "won" && c.kind !== "won") return false;
    if (state === "lost" && c.kind !== "lost") return false;
    if (state === "closed" && c.kind === "open") return false;
    if (api.funnel_code && !c.stages.some((s) => s.funnel_code === api.funnel_code)) return false;
    if (api.sub_stage_id && !c.stages.some((s) => s.id === api.sub_stage_id)) return false;
    return true;
  });
}

export function OpportunityBoard({
  items,
  total,
  api,
  grouping,
  onGrouping,
}: {
  items: Opportunity[];
  total: number;
  api: UrlFilter;
  grouping: BoardGrouping;
  onGrouping: (g: BoardGrouping) => void;
}) {
  const cfg = useConfig().data;
  const totals = useStageTotals(api);
  const [dragging, setDragging] = React.useState<Opportunity | null>(null);
  const [over, setOver] = React.useState<string | null>(null);
  const [move, setMove] = React.useState<{ si: Opportunity; stageId?: string } | null>(null);
  const columns = visibleColumns(boardColumns(cfg, grouping), api);
  const byStage = new Map((totals.data ?? []).map((t) => [t.sub_stage_id, t]));
  const columnOf = (si: Opportunity) => columns.find((c) => c.stages.some((s) => s.id === si.sub_stage_id))?.key;

  const drop = (col: Column) => {
    setOver(null);
    const si = dragging;
    setDragging(null);
    if (!si || columnOf(si) === col.key) return;
    // The column's first stage; the dialog lets the user pick another one in it.
    setMove({ si, stageId: col.stages[0]?.id });
  };

  return (
    <section aria-label="Kanban board" className="flex min-w-0 flex-col gap-2.5">
      <div className="flex flex-wrap items-center gap-2.5 text-xs text-ink-muted">
        <span>Columns</span>
        <div role="group" aria-label="Kanban columns" className="inline-flex h-8 gap-0.5 rounded-pill bg-lane-bg p-[3px]">
          {(
            [
              ["group", "Stage groups"],
              ["sub", "Every sub-stage"],
            ] as const
          ).map(([g, label]) => (
            <button
              key={g}
              type="button"
              aria-pressed={grouping === g}
              onClick={() => onGrouping(g)}
              className={cn("rounded-pill px-3 text-xs", grouping === g ? "bg-brand font-medium text-white" : "text-ink-body hover:text-ink")}
            >
              {label}
            </button>
          ))}
        </div>
        <span className="inline-flex items-center gap-1.5">
          <GripVertical className="size-3.5" aria-hidden />
          Drag a card to another column to change its stage, or use its Change stage button.
        </span>
        {total > items.length ? (
          <span className="text-xs">
            Cards: the {items.length} largest of {total}; column totals cover all {total}.
          </span>
        ) : null}
      </div>

      {totals.isError ? <QueryErrorState error={totals.error} onRetry={() => totals.refetch()} /> : null}
      <TopScrollX>
        <div className="flex w-max items-start gap-3">
          {columns.map((col) => {
            const cards = items.filter((si) => col.stages.some((s) => s.id === si.sub_stage_id));
            const t = col.stages.reduce(
              (acc, s) => {
                const x = byStage.get(s.id);
                return x ? { count: acc.count + x.count, value: acc.value + x.value_usd, weighted: acc.weighted + x.weighted_usd } : acc;
              },
              { count: 0, value: 0, weighted: 0 }
            );
            const canDrop = !!dragging && columnOf(dragging) !== col.key;
            return (
              <div
                key={col.key}
                aria-label={`${col.label} column`}
                onDragOver={(e) => {
                  if (!canDrop) return;
                  e.preventDefault();
                  setOver(col.key);
                }}
                onDragLeave={() => setOver((o) => (o === col.key ? null : o))}
                onDrop={(e) => {
                  e.preventDefault();
                  drop(col);
                }}
                className={cn(
                  "box-border flex w-60 flex-none flex-col gap-2 rounded-tile bg-lane-bg p-3",
                  over === col.key && "ring-2 ring-brand",
                  canDrop && over !== col.key && "ring-1 ring-brand-border"
                )}
              >
                <div className="px-1 pt-0.5 pb-1.5" title={col.sub}>
                  <div className="flex items-center gap-[7px] text-xs font-semibold text-ink">
                    <span aria-hidden className={cn("size-2 flex-none rounded-full", col.dot)} />
                    <span className="min-w-0 truncate">{col.label}</span>
                    <small className="ml-auto text-xs font-normal whitespace-nowrap text-ink-muted tabular-nums">
                      {totals.data ? `${t.count} · ${formatMoney(t.value)}` : "…"}
                    </small>
                  </div>
                  {col.kind === "open" ? (
                    <div className="mt-0.5 pl-[15px] text-xs text-ink-muted tabular-nums">{formatMoney(t.weighted)} weighted</div>
                  ) : null}
                </div>
                {cards.map((si) => (
                  <BoardCard
                    key={si.id}
                    si={si}
                    onDragStart={() => setDragging(si)}
                    onDragEnd={() => {
                      setDragging(null);
                      setOver(null);
                    }}
                    onChangeStage={() => setMove({ si })}
                  />
                ))}
                {cards.length === 0 ? (
                  <div className="px-1 py-4 text-center text-xs text-ink-muted">{t.count ? `${t.count} beyond the cards shown` : "Nothing here"}</div>
                ) : null}
              </div>
            );
          })}
        </div>
      </TopScrollX>

      {move ? <LifecycleDialog si={move.si} action="transition" presetStage={move.stageId} onClose={() => setMove(null)} /> : null}
    </section>
  );
}

function BoardCard({
  si,
  onDragStart,
  onDragEnd,
  onChangeStage,
}: {
  si: Opportunity;
  onDragStart: () => void;
  onDragEnd: () => void;
  onChangeStage: () => void;
}) {
  const reason = opportunityActionReasons(si).changeStage;
  const closed = si.stage_type !== "open";
  const close = si.expected_close_date;
  const overdue = !closed && !!close && close < todayIso();
  const meta = closed
    ? si.actual_close_date
      ? formatDayMonYear(si.actual_close_date)
      : ""
    : close
      ? formatDayMonYear(close)
      : "No close date";
  return (
    <div
      draggable={!reason}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", si.id);
        onDragStart();
      }}
      onDragEnd={onDragEnd}
      title={reason ?? "Drag to another column to change the stage"}
      className={cn(
        "flex flex-col gap-1 rounded-tile border border-glass-line bg-surface p-3 shadow-card transition-[border-color,box-shadow] hover:border-table-header-border hover:shadow-raise",
        !reason && "cursor-grab active:cursor-grabbing",
        si.on_hold && "opacity-75"
      )}
    >
      <Link href={`/opportunities/${si.id}`} draggable={false} className="text-sm leading-[1.35] font-medium text-ink hover:underline">
        {si.name}
      </Link>
      <small className="text-xs text-ink-muted">{si.account_name}</small>
      <small className="text-xs text-ink-muted">
        {closed ? (si.stage_type === "won" ? "Closed won" : "Closed lost") : si.sub_stage_name} · {si.owner_name}
      </small>
      <span className="mt-1 flex items-baseline justify-between text-sm font-semibold text-ink tabular-nums">
        {formatMoney(si.estimated_value_usd)}
        <span className={cn("text-xs font-normal", overdue ? "text-danger" : "text-ink-muted")}>{meta}</span>
      </span>
      {si.on_hold ? (
        <div className="flex gap-1">
          <StatusBadge value="On Hold" />
        </div>
      ) : null}
      {si.needs_attention ? (
        <div className="flex items-center gap-1.5 text-xs text-danger">
          <AlertTriangle className="size-3" aria-hidden />
          {overdue ? "Past its expected close" : `${si.days_in_stage} days in this stage`}
        </div>
      ) : null}
      {/* Keyboard / screen-reader alternative to dragging. */}
      <GatedButton type="button" variant="ghost" size="xs" reason={reason} onClick={onChangeStage} className="-ml-2 self-start text-link">
        <ArrowRightLeft className="size-3" /> Change stage
      </GatedButton>
    </div>
  );
}
