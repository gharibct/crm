"use client";

import * as React from "react";

import { ExportButton } from "@/components/forms/export-button";
import { SegmentFilter } from "@/components/forms/filter-toolbar";
import { SortTh, TD } from "@/components/shared/glass-kit";
import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { useOpportunityHistory, useOpportunityJourney, type HistoryRow, type Journey } from "@/lib/api/opportunities";
import { formatDayMonYear } from "@/lib/format-date";
import { cn } from "@/lib/utils";

// Stage history tab (UX redesign "The journey so far"): three summary tiles, then a Road view (every stage as a
// numbered step with the date it was entered and how long it stayed; the longest stretch highlighted) or a List
// view (the same rows as a table, with probability, who changed it and remarks). Days in stage and the totals come
// from the server (services/opportunities.with_durations / journey_summary); nothing is counted here.

type View = "road" | "list";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function OpportunityStageHistory({ id }: { id: string }) {
  const [view, setView] = React.useState<View>("road");
  const history = useOpportunityHistory(id);
  const journey = useOpportunityJourney(id);

  const loading = history.isLoading || journey.isLoading;
  const failed = history.isError ? history : journey.isError ? journey : null;
  const rows = history.data ?? [];

  return (
    <section aria-label="Timeline" className="rounded-card border border-glass-line bg-glass-card p-5 shadow-card backdrop-blur-[var(--blur-card)] sm:p-6">
      <div className="mb-4 flex flex-wrap items-start gap-3">
        <div className="min-w-0">
          <h2 className="text-md font-semibold text-ink">The journey so far</h2>
          <p className="mt-1 text-xs text-ink-muted">Every stage this opportunity passed through, and how long it stayed</p>
        </div>
        <div className="ml-auto">
          <SegmentFilter<View>
            label="View"
            value={view}
            onChange={setView}
            options={[
              { value: "road", label: "Road" },
              { value: "list", label: "List" },
            ]}
          />
        </div>
      </div>

      {loading ? (
        <LoadingState />
      ) : failed ? (
        <QueryErrorState error={failed.error} onRetry={() => failed.refetch()} />
      ) : rows.length === 0 || !journey.data ? (
        <div className="px-3 py-9 text-center text-sm text-ink-muted">
          <b className="mb-1 block font-medium text-ink-body">No stage changes yet</b>
          Each change of stage is recorded here.
        </div>
      ) : (
        <>
          <Stats journey={journey.data} />
          {view === "road" ? <Road rows={rows} journey={journey.data} /> : <HistoryTable rows={rows} journey={journey.data} />}
        </>
      )}
    </section>
  );
}

function Tile({ label, value, sub, warn }: { label: string; value: string; sub: string; warn?: boolean }) {
  return (
    <div className="min-w-0 rounded-tile border border-line bg-surface/60 px-4 py-3.5">
      <small className="block text-xs text-ink-muted">{label}</small>
      <b className={cn("mt-1 mb-0.5 block text-xl font-medium tracking-tight tabular-nums", warn ? "text-warning" : "text-ink")}>{value}</b>
      <span className="block truncate text-xs text-ink-muted">{sub}</span>
    </div>
  );
}

function Stats({ journey: j }: { journey: Journey }) {
  return (
    <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
      <Tile
        label={j.outcome === "open" ? "Open for" : "Took"}
        value={plural(j.total_days, "day")}
        sub={`${formatDayMonYear(j.start_date)} → ${j.end_date ? formatDayMonYear(j.end_date) : "today"}`}
      />
      <Tile
        label="By funnel level"
        value={j.by_funnel.length ? j.by_funnel.map((f) => `${f.funnel_code} ${f.days}d`).join(" · ") : "—"}
        sub={j.by_funnel.length ? plural(j.by_funnel.reduce((n, f) => n + f.stages, 0), "stage") : "No open stage yet"}
      />
      <Tile label="Longest stage" value={j.longest_days === null ? "—" : plural(j.longest_days, "day")} sub={j.longest_stage || "—"} warn={j.longest_days !== null} />
    </div>
  );
}

/** The journey as numbered steps (redesign `.steps2.jr`): stage name, entry date and a days chip under each. */
function Road({ rows, journey }: { rows: HistoryRow[]; journey: Journey }) {
  const n = rows.length;
  const longest = journey.longest_days !== null ? rows.findIndex((r) => r.days_in_stage === journey.longest_days) : -1;
  const open = journey.outcome === "open";
  const fill = open && n > 1 ? ((n - 0.5) / n) * 100 : 100;
  return (
    <>
      <div className="overflow-x-auto">
        <div style={{ minWidth: n * 112 }} className="pt-1">
          <ol className="grid list-none" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
            {rows.map((h, i) => {
              const cur = h.is_current && open;
              const final = i === n - 1 && h.to_stage_type !== "open";
              return (
                <li
                  key={h.id}
                  aria-current={cur ? "step" : undefined}
                  title={`${h.to_sub_stage}${h.to_funnel_code ? ` (${h.to_funnel_code})` : ""}${h.is_backward ? " · moved back" : ""}${h.inherited ? " · before the split" : ""}`}
                  className={cn("flex min-w-0 flex-col items-center gap-2 px-1 text-center", h.inherited && "opacity-70")}
                >
                  <span
                    className={cn(
                      "grid size-7 place-items-center rounded-full border-[1.5px] text-xs font-semibold tabular-nums",
                      cur
                        ? "border-brand bg-brand text-white shadow-[0_0_0_4px_var(--color-info-soft)]"
                        : final && h.to_stage_type === "lost"
                          ? "border-transparent bg-bar-gross text-ink-muted"
                          : "border-transparent bg-info-soft text-forecast-commit",
                      h.is_backward && "border-dashed border-warning-strong",
                    )}
                  >
                    {final ? (h.to_stage_type === "won" ? "✓" : "×") : i + 1}
                  </span>
                  <span className="text-xs leading-[1.35] text-ink-muted">
                    <b className="block font-semibold text-ink">{h.to_sub_stage}</b>
                    {formatDayMonYear(h.effective_date)}
                    {h.days_in_stage !== null ? (
                      <em
                        className={cn(
                          "mx-auto mt-1.5 table h-5 rounded-control px-2 text-xs leading-5 font-semibold not-italic tabular-nums",
                          i === longest ? "bg-attention-bg text-attention-fg" : "bg-info-soft text-forecast-commit",
                        )}
                      >
                        {h.days_in_stage}d{h.is_current ? " so far" : ""}
                      </em>
                    ) : null}
                  </span>
                </li>
              );
            })}
          </ol>
          <div className="relative mt-4 h-1 overflow-hidden rounded-2xs bg-bar-track">
            <i
              className={cn(
                "absolute inset-y-0 left-0 rounded-2xs",
                journey.outcome === "lost" ? "bg-forecast-pipeline" : "bg-linear-to-r from-forecast-best to-forecast-commit",
              )}
              style={{ width: `${fill.toFixed(1)}%` }}
            />
          </div>
          <p className="mt-2.5 text-xs text-ink-muted">Start · created at {rows[0].to_sub_stage}</p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-x-[18px] gap-y-1.5 text-xs text-ink-muted">
        <span className="inline-flex items-center gap-1.5">
          <i aria-hidden className="size-2.5 rounded-full bg-info-soft shadow-select" />
          Stage entered
        </span>
        {longest >= 0 ? (
          <span className="inline-flex items-center gap-1.5">
            <em className="h-4 rounded-md bg-attention-bg px-1.5 text-2xs leading-4 font-semibold text-attention-fg not-italic">{journey.longest_days}d</em>
            Longest stretch
          </span>
        ) : null}
        {rows.some((r) => r.is_backward) ? (
          <span className="inline-flex items-center gap-1.5">
            <i aria-hidden className="size-2.5 rounded-full border-2 border-dashed border-warning-strong" />
            Moved back
          </span>
        ) : null}
      </div>
    </>
  );
}

function HistoryTable({ rows, journey }: { rows: HistoryRow[]; journey: Journey }) {
  return (
    <div className="-mx-5 overflow-x-auto sm:-mx-6">
      <div className="flex justify-end px-5 pb-2 sm:px-6">
        <ExportButton
          size="sm"
          title="Opportunity stage history"
          columns={[
            { header: "Stage", value: (h: HistoryRow) => h.to_sub_stage },
            { header: "Funnel code", value: (h) => h.to_funnel_code },
            { header: "Entered", value: (h) => h.effective_date },
            { header: "Days in stage", value: (h) => h.days_in_stage },
            { header: "Probability %", value: (h) => h.probability },
            { header: "Moved back", value: (h) => (h.is_backward ? "Yes" : "No") },
            { header: "Changed by", value: (h) => h.changed_by_name },
            { header: "Remarks", value: (h) => h.remarks },
          ]}
          rows={() => rows}
        />
      </div>
      <table className="w-full min-w-[760px] table-fixed border-collapse text-sm">
        <colgroup>
          <col className="w-[5%]" />
          <col className="w-[27%]" />
          <col className="w-[13%]" />
          <col className="w-[12%]" />
          <col className="w-[9%]" />
          <col className="w-[14%]" />
          <col className="w-[20%]" />
        </colgroup>
        <thead className="border-b border-line">
          <tr>
            <SortTh label="#" />
            <SortTh label="Stage" />
            <SortTh label="Entered" />
            <SortTh label="Days in stage" right />
            <SortTh label="Prob." right />
            <SortTh label="Changed by" />
            <SortTh label="Remarks" />
          </tr>
        </thead>
        <tbody>
          {rows.map((h, i) => (
            <tr key={h.id} className={cn("last:[&>td]:border-b-0", h.inherited && "text-ink-muted")}>
              <td className={cn(TD, "text-ink-muted tabular-nums")}>{i + 1}</td>
              <td className={TD}>
                <div className="truncate font-medium text-ink">
                  {h.to_sub_stage}
                  {h.to_funnel_code ? <span className="ml-1.5 text-xs font-normal text-ink-muted">{h.to_funnel_code}</span> : null}
                </div>
                <div className="mt-0.5 flex flex-wrap gap-1.5 text-xs text-ink-muted">
                  {h.is_backward ? <span className="text-warning">Moved back</span> : null}
                  {h.inherited ? <span>Before the split</span> : null}
                </div>
              </td>
              <td className={cn(TD, "tabular-nums")} title={`Recorded ${formatDayMonYear(h.recorded_at)}`}>
                {formatDayMonYear(h.effective_date)}
              </td>
              <td className={cn(TD, "text-right tabular-nums", h.days_in_stage !== null && h.days_in_stage === journey.longest_days && "font-medium text-danger")}>
                {h.days_in_stage === null ? "—" : `${h.days_in_stage}${h.is_current ? " so far" : ""}`}
              </td>
              <td className={cn(TD, "text-right tabular-nums")}>{h.probability}%</td>
              <td className={cn(TD, "truncate")}>{h.changed_by_name || "—"}</td>
              <td className={cn(TD, "truncate")} title={h.remarks ?? undefined}>
                {h.remarks || "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
