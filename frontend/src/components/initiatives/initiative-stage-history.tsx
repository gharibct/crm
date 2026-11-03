"use client";

import * as React from "react";

import { EmptyState } from "@/components/forms/empty-state";
import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import type { MainStatus } from "@/lib/api/config";
import { useInitiativeHistory, useInitiativeJourney, type HistoryRow, type Journey } from "@/lib/api/initiatives";
import { formatDayMonYear } from "@/lib/format-date";
import { cn } from "@/lib/utils";

// Stage history tab (redesign 2026-11): summary tiles plus a Road view (the journey
// as a winding road, one stop per history row) and a List view (the same rows as a
// table). Days in stage and the totals come from the server
// (services/initiatives.with_durations / journey_summary); nothing is counted here.

type View = "road" | "list";

const STATUS_LABEL: Record<MainStatus, string> = { Prospect: "As a prospect", Lead: "As a lead", Opportunity: "As an opportunity" };
const STATUS_TEXT: Record<MainStatus, string> = {
  Prospect: "text-group-prospect",
  Lead: "text-group-lead-strong",
  Opportunity: "text-brand",
};

/** Pin / dot colour of a stop: its Main Status, or won / lost for the closing row. */
function stopTone(h: HistoryRow): string {
  if (h.to_stage_type === "won") return "bg-success-strong";
  if (h.to_stage_type === "lost") return "bg-lost-strong";
  return { Prospect: "bg-group-prospect", Lead: "bg-group-lead", Opportunity: "bg-brand" }[h.to_main_status];
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function InitiativeStageHistory({ id }: { id: string }) {
  const [view, setView] = React.useState<View>("road");
  const history = useInitiativeHistory(id);
  const journey = useInitiativeJourney(id);

  const loading = history.isLoading || journey.isLoading;
  const failed = history.isError ? history : journey.isError ? journey : null;
  const rows = history.data ?? [];

  return (
    <section aria-label="Stage history" className="flex flex-col gap-4 rounded-xl border border-line bg-surface px-5 pt-4 pb-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2.5">
        <div>
          <h2 className="text-[15px] font-semibold text-ink">The journey so far</h2>
          <p className="text-xs text-ink-muted">Every stage this initiative passed through, and how long it stayed</p>
        </div>
        <div role="group" aria-label="View" className="flex h-8 overflow-hidden rounded-lg border border-field-border">
          {(["road", "list"] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => setView(v)}
              className={cn("px-3 text-[13px]", view === v ? "bg-brand font-semibold text-white" : "bg-surface font-medium text-ink-body")}
            >
              {v === "road" ? "Road" : "List"}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <LoadingState />
      ) : failed ? (
        <QueryErrorState error={failed.error} onRetry={() => failed.refetch()} />
      ) : rows.length === 0 || !journey.data ? (
        <EmptyState>No stage changes recorded yet.</EmptyState>
      ) : (
        <>
          <Stats journey={journey.data} />
          {view === "road" ? <Road rows={rows} journey={journey.data} /> : <HistoryTable rows={rows} />}
        </>
      )}
    </section>
  );
}

function Stats({ journey: j }: { journey: Journey }) {
  const range = `${formatDayMonYear(j.start_date)} → ${j.end_date ? formatDayMonYear(j.end_date) : "today"}`;
  const tiles: { label: string; value: string; sub: string; tone: string }[] = [
    { label: j.outcome === "open" ? "Open for" : "Total journey", value: plural(j.total_days, "day"), sub: range, tone: "text-ink" },
    ...j.by_status.map((s) => ({
      label: STATUS_LABEL[s.main_status],
      value: plural(s.days, "day"),
      sub: plural(s.stages, "stage"),
      tone: STATUS_TEXT[s.main_status],
    })),
    ...(j.longest_days !== null
      ? [{ label: "Longest stage", value: plural(j.longest_days, "day"), sub: j.longest_stage, tone: "text-warning" }]
      : []),
  ];
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-2.5">
      {tiles.map((t) => (
        <div key={t.label} className="rounded-[10px] border border-line px-3 py-2.5">
          <div className="text-xs text-ink-muted">{t.label}</div>
          <div className={cn("text-lg font-bold tabular-nums", t.tone)}>{t.value}</div>
          <div className="truncate text-xs text-ink-muted">{t.sub}</div>
        </div>
      ))}
    </div>
  );
}

// --- Road view -------------------------------------------------------------------
// Stops run left to right on even rows and right to left on odd rows, joined by
// U-turns, PER_ROW stops a row. Positions are percentages across, pixels down.

const PER_ROW = 6;
const ROW_H = 166; // px between road rows
const ROAD_TOP = 128; // px from the top to the first road (room for the labels)
const ROAD_W = 22; // road thickness, px
const slotX = (row: number, slot: number) => (row % 2 === 0 ? 7 + slot * 16 : 87 - slot * 16);

function Road({ rows, journey }: { rows: HistoryRow[]; journey: Journey }) {
  const n = rows.length;
  const roadRows = Math.ceil(n / PER_ROW);
  const height = ROAD_TOP + (roadRows - 1) * ROW_H + ROAD_W + 44;
  const pos = rows.map((_, i) => ({ row: Math.floor(i / PER_ROW), x: slotX(Math.floor(i / PER_ROW), i % PER_ROW) }));
  const longestIndex = journey.longest_days ? rows.findIndex((r) => r.days_in_stage === journey.longest_days) : -1;
  const closed = rows[n - 1].to_stage_type !== "open";
  const aria = `Stage journey: ${rows.map((h) => `${h.to_sub_stage} on ${formatDayMonYear(h.effective_date)}`).join(", ")}`;
  const statuses = Array.from(new Set(rows.map((r) => r.to_main_status)));
  const dash = "repeating-linear-gradient(90deg, var(--color-surface-subtle) 0 14px, transparent 14px 26px)";

  return (
    <>
      <div className="overflow-x-auto">
        <div role="img" aria-label={aria} className="relative min-w-[780px] rounded-xl bg-road-bg" style={{ height }}>
          {/* Roads and U-turns */}
          {Array.from({ length: roadRows }, (_, r) => {
            const top = ROAD_TOP + r * ROW_H;
            const hasNext = r < roadRows - 1;
            const entry = r === 0 ? 3 : r % 2 === 1 ? 91 : 9;
            const lastInRow = pos.filter((p) => p.row === r).at(-1)!.x;
            const exit = hasNext ? (r % 2 === 0 ? 91 : 9) : lastInRow;
            const left = Math.min(entry, exit);
            const right = Math.max(entry, exit);
            return (
              <React.Fragment key={r}>
                <div
                  className={cn("absolute bg-road", r === 0 && "rounded-l-full")}
                  style={{ left: `${left}%`, width: `${right - left}%`, top, height: ROAD_W }}
                >
                  <div className="absolute inset-x-3 top-2.5 h-0.5" style={{ background: dash }} />
                </div>
                {hasNext ? (
                  <div
                    className="absolute box-border border-road"
                    style={{
                      top,
                      width: 58,
                      height: ROW_H + ROAD_W,
                      borderWidth: ROAD_W,
                      ...(r % 2 === 0
                        ? { left: "calc(91% - 1px)", borderLeftWidth: 0, borderRadius: "0 94px 94px 0" }
                        : { left: "calc(9% - 57px)", borderRightWidth: 0, borderRadius: "94px 0 0 94px" }),
                    }}
                  />
                ) : null}
              </React.Fragment>
            );
          })}

          <div className="absolute text-[11px] font-bold tracking-wide text-road uppercase" style={{ left: "3%", top: ROAD_TOP + ROAD_W + 8 }}>
            Start · created as {journey.created_as ?? rows[0].to_main_status}
          </div>

          {/* Days between consecutive stops */}
          {rows.slice(0, -1).map((h, i) => {
            if (h.days_in_stage === null) return null;
            const a = pos[i];
            const b = pos[i + 1];
            const turn = a.row !== b.row;
            const x = turn ? (a.row % 2 === 0 ? 95.5 : 4.5) : (a.x + b.x) / 2;
            const top = ROAD_TOP + a.row * ROW_H + (turn ? (ROW_H + ROAD_W) / 2 - 7 : 4);
            return (
              <span
                key={h.id}
                title={`${plural(h.days_in_stage, "day")} in ${h.to_sub_stage}`}
                className={cn(
                  "absolute -translate-x-1/2 rounded-full px-1.5 text-[11px] leading-[14px] font-bold tabular-nums",
                  i === longestIndex ? "bg-attention-bg text-attention-fg" : "bg-surface text-ink-body"
                )}
                style={{ left: `${x}%`, top }}
              >
                {h.days_in_stage}d
              </span>
            );
          })}

          {/* Stops */}
          {rows.map((h, i) => {
            const p = pos[i];
            const last = i === n - 1;
            const final = last && closed;
            const sub = h.is_current
              ? `${formatDayMonYear(h.effective_date)} · ${h.days_in_stage}d so far`
              : formatDayMonYear(h.effective_date);
            return (
              <div
                key={h.id}
                className={cn("absolute flex w-[104px] -translate-x-1/2 flex-col items-center justify-end text-center", h.inherited && "opacity-70")}
                style={{ left: `${p.x}%`, top: ROAD_TOP + p.row * ROW_H - (ROAD_TOP - 4) - (final ? 4 : 0), height: ROAD_TOP - 4 + (final ? 34 : 26) }}
              >
                <span className="line-clamp-2 text-xs leading-tight font-bold text-ink">{h.to_sub_stage}</span>
                <span className="mb-1.5 text-[11px] text-ink-muted tabular-nums">{sub}</span>
                <span
                  title={`${h.to_main_status} · ${h.to_sub_stage}${h.to_funnel_code ? ` (${h.to_funnel_code})` : ""}${h.is_backward ? " · moved back" : ""}${h.inherited ? " · before the split" : ""}`}
                  className={cn(
                    "box-border flex flex-none items-center justify-center rounded-full border-3 font-bold text-white shadow-md",
                    final ? "size-8.5 text-sm" : "size-6.5 text-xs",
                    h.is_backward ? "border-dashed border-warning-strong" : "border-surface",
                    stopTone(h)
                  )}
                >
                  {final ? (h.to_stage_type === "won" ? "✓" : "✕") : i + 1}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-ink-muted">
        {statuses.map((s) => (
          <span key={s} className="inline-flex items-center gap-1.5">
            <span className={cn("size-3 rounded-full", { Prospect: "bg-group-prospect", Lead: "bg-group-lead", Opportunity: "bg-brand" }[s])} />
            {s} stage
          </span>
        ))}
        {journey.outcome === "won" ? (
          <span className="inline-flex items-center gap-1.5"><span className="size-3 rounded-full bg-success-strong" />Won</span>
        ) : journey.outcome === "lost" ? (
          <span className="inline-flex items-center gap-1.5"><span className="size-3 rounded-full bg-lost-strong" />Lost</span>
        ) : null}
        {longestIndex >= 0 ? (
          <span className="inline-flex items-center gap-1.5">
            <span className="rounded-full bg-attention-bg px-1.5 font-bold text-attention-fg">{journey.longest_days}d</span>Longest stretch
          </span>
        ) : null}
        {rows.some((r) => r.is_backward) ? (
          <span className="inline-flex items-center gap-1.5">
            <span className="size-3 rounded-full border-2 border-dashed border-warning-strong" />Moved back
          </span>
        ) : null}
        {journey.skipped_statuses.length ? (
          <span>
            {journey.skipped_statuses.join(" and ")} stages were skipped: it was created as {journey.created_as === "Opportunity" ? "an" : "a"}{" "}
            {journey.created_as?.toLowerCase()}
          </span>
        ) : null}
      </div>
    </>
  );
}

// --- List view -------------------------------------------------------------------

function HistoryTable({ rows }: { rows: HistoryRow[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] text-[13px]">
        <thead>
          <tr className="bg-surface-subtle text-left text-[11px] tracking-wide text-ink-muted uppercase">
            <th className="px-3 py-2.5 font-semibold">Stage</th>
            <th className="px-3 py-2.5 font-semibold">Entered</th>
            <th className="px-3 py-2.5 text-right font-semibold">Days in stage</th>
            <th className="px-3 py-2.5 text-right font-semibold">Probability</th>
            <th className="px-3 py-2.5 font-semibold">Changed by</th>
            <th className="px-3 py-2.5 font-semibold">Remarks</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((h) => (
            <tr key={h.id} className={cn("border-t border-line-soft align-top", h.inherited && "text-ink-muted")}>
              <td className="px-3 py-2.5">
                <span className={cn("mr-2 inline-block size-2 rounded-full", stopTone(h))} aria-hidden />
                <b className="font-semibold">{h.to_sub_stage}</b>
                {h.to_funnel_code ? <span className="ml-1.5 text-ink-muted">{h.to_funnel_code}</span> : null}
                <div className="mt-0.5 flex flex-wrap gap-1.5 pl-4 text-xs text-ink-muted">
                  <span>{h.to_main_status}</span>
                  {h.is_backward ? <span className="font-semibold text-warning">Moved back</span> : null}
                  {h.inherited ? <span>Before the split</span> : null}
                </div>
              </td>
              <td className="px-3 py-2.5 whitespace-nowrap tabular-nums" title={`Recorded ${formatDayMonYear(h.recorded_at)}`}>
                {formatDayMonYear(h.effective_date)}
              </td>
              <td className="px-3 py-2.5 text-right tabular-nums">
                {h.days_in_stage === null ? "—" : h.is_current ? `${h.days_in_stage} (so far)` : h.days_in_stage}
              </td>
              <td className="px-3 py-2.5 text-right tabular-nums">{h.probability}%</td>
              <td className="px-3 py-2.5 text-ink-body">{h.changed_by_name || "—"}</td>
              <td className="px-3 py-2.5 text-ink-body">{h.remarks || "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
