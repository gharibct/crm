"use client";

import { useRouter } from "next/navigation";

import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import type { UrlFilter } from "@/hooks/use-url-filter";
import { usePipelineOpportunities, type PipelineDashboard } from "@/lib/api/analytics";
import { formatDayMonYear } from "@/lib/format-date";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { DrillEmpty, DrillKpis, DrillRow, DrillShell } from "../shared/drill-shell";
import { flagText } from "./opportunity-table";
import { CodePill, type Drill } from "./ui";

// The API page cap: a selection larger than this says so and links to the full list.
const LIMIT = 200;
const WBAR: Record<string, string> = { L1: "bg-forecast-commit", L2: "bg-forecast-best" };

/** Pipeline drill-down: the open deals behind the selected mark, largest first. */
export function DrillPanel({
  drill,
  filter,
  d,
  onClose,
}: {
  drill: Drill | null;
  filter: UrlFilter;
  d: PipelineDashboard;
  onClose: () => void;
}) {
  const router = useRouter();
  const q = usePipelineOpportunities(
    // Drills below the filter row follow it (a quarter bar's drill sets its own quarter in drill.filter); a header
    // KPI's drill ignores it: every open deal, whatever the close date.
    drill?.unfiltered ? { close: "all" } : { ...filter, ...drill?.filter },
    { ...drill?.params, sort: "value", skip: 0, limit: LIMIT },
    Boolean(drill),
  );
  const stages = drill?.extra === "stages" ? d.funnel.filter((s) => s.funnel_code === drill.params?.funnel_code) : [];
  const quarter = drill?.extra === "quarter" && drill.quarter ? d.quarters[drill.quarter - 1] : null;
  const rows = q.data?.items ?? [];

  const extra = stages.length ? (
    <div className="border-b border-line px-6 pt-2 pb-3.5">
      <table className="w-full border-collapse text-sm tabular-nums">
        <thead>
          <tr className="text-xs text-ink-muted">
            <th className="py-1.5 text-left font-medium">Stage</th>
            <th className="py-1.5 text-right font-medium">Deals</th>
            <th className="py-1.5 text-right font-medium">Gross</th>
            <th className="py-1.5 text-right font-medium">Weighted</th>
          </tr>
        </thead>
        <tbody>
          {stages.map((s) => (
            <tr key={s.key} className="border-t border-line">
              <td className="py-1.5">
                {s.label}
                <div className="text-xs text-ink-muted">{s.probability ?? 0}% default</div>
              </td>
              <td className="py-1.5 text-right">{s.count}</td>
              <td className="py-1.5 text-right">{formatMoney(s.value)}</td>
              <td className="py-1.5 text-right whitespace-nowrap">
                <span className="mr-2 inline-block h-1.5 w-12 overflow-hidden rounded-xs bg-bar-track align-middle">
                  <i
                    className={cn("block h-full", WBAR[drill?.params?.funnel_code ?? ""] ?? "bg-bar-weighted")}
                    style={{ width: `${s.value ? Math.round((s.weighted / s.value) * 100) : 0}%` }}
                  />
                </span>
                {formatMoney(s.weighted)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ) : quarter ? (
    <DrillKpis
      items={[
        ["L0", formatMoney(quarter.won - quarter.won_l0x)],
        ["L0-X", formatMoney(quarter.won_l0x)],
        ["L1", formatMoney(quarter.commit)],
        ["Target", quarter.target ? formatMoney(quarter.target) : "N/A"],
        ["Forecast", formatMoney(quarter.won + quarter.commit)],
      ]}
    />
  ) : null;

  return (
    <DrillShell
      open={Boolean(drill)}
      onClose={onClose}
      kind={drill?.kind ?? ""}
      title={drill?.title ?? ""}
      sub={
        drill ? (
          <>
            {drill.count} open opportunit{drill.count === 1 ? "y" : "ies"}
            {drill.value != null ? ` · ${formatMoney(drill.value)} gross · ${formatMoney(drill.weighted)} weighted` : ""}
          </>
        ) : null
      }
      extra={extra}
      listHref={drill?.href ?? {}}
      listCount={q.data?.total ?? drill?.count ?? 0}
    >
      {q.isLoading ? (
        <LoadingState />
      ) : q.isError ? (
        <QueryErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : rows.length === 0 ? (
        <DrillEmpty title="No open opportunities">
          {quarter?.is_past
            ? `${quarter.label.split(" ")[0]} has closed. Its bookings are in Sales performance.`
            : "Nothing matches this selection with the current filters."}
        </DrillEmpty>
      ) : (
        rows.map((o) => (
          <DrillRow
            key={o.id}
            onOpen={() => router.push(`/opportunities/${o.id}`)}
            title={o.name}
            value={formatMoney(o.value)}
            left={
              <>
                <small>
                  {o.code} · {o.account_name}
                </small>
                <small className="flex! items-center gap-1.5">
                  <CodePill code={o.funnel_code} /> {o.sub_stage_name} · {o.owner_name}
                </small>
                {o.attention_flags.length ? (
                  <small>
                    {o.attention_flags.map((f, i) => {
                      const [txt, hot] = flagText(f, o);
                      return (
                        <span key={f} className={cn(hot && "text-danger")}>
                          {i ? " · " : ""}
                          {txt}
                        </span>
                      );
                    })}
                  </small>
                ) : null}
              </>
            }
            right={
              <>
                <small>
                  {o.probability}% · {formatMoney(o.weighted)}
                </small>
                <small className={cn(o.overdue_days != null && "text-danger")}>
                  {o.expected_close_date ? formatDayMonYear(o.expected_close_date) : "No close date"}
                </small>
                <small className={cn(o.days_in_stage > 90 && "text-danger")}>{o.days_in_stage} days in stage</small>
              </>
            }
          />
        ))
      )}
      {q.data && q.data.total > rows.length ? (
        <p className="px-6 py-3 text-xs text-ink-muted">
          Showing the {rows.length} largest of {q.data.total}. Open them all in Sales opportunities.
        </p>
      ) : null}
    </DrillShell>
  );
}
