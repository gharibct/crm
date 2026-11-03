"use client";

import * as React from "react";
import Link from "next/link";

import { NativeSelect } from "@/components/ui/native-select";
import { EmptyState } from "@/components/forms/empty-state";
import { OpportunityFilterBar } from "@/components/opportunities/opportunity-filter-bar";
import { Card, KpiRow, KpiTile, LoadingState, PageShell, ScreenState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { useOppFilter } from "@/hooks/use-opp-filter";
import { usePipeline } from "@/lib/api/analytics";
import { currentFy, fyQuarters, todayIso, useConfig } from "@/lib/api/config";
import { targetToFilter, useTargets, type Target } from "@/lib/api/targets";
import { formatMoney, formatPct } from "@/lib/money";
import { useSession } from "@/stores/session";
import { ProgressBar, TargetQuarterChart } from "./charts";
import { BreakdownCard, DealList, PipelineKpis, StageAndQuarterCards, useDrill } from "./pipeline-panels";

/** Picks the dashboard's headline target: the requested one, else a company-wide
 *  target, else a top-level unit target, else the first published one. */
function headlineTarget(targets: Target[], requested: string): Target | undefined {
  return (
    targets.find((t) => t.id === requested) ??
    targets.find((t) => !t.org_unit_id && !t.salesperson_id && !Object.keys(t.dimensions).length) ??
    targets.find((t) => t.org_unit_id) ??
    targets[0]
  );
}

export function DashboardView() {
  const user = useSession((s) => s.user);
  const config = useConfig();
  const cfg = config.data;
  const fy = currentFy(cfg);
  const { filter, setFilter, extras, setExtras } = useOppFilter({}, ["target", "by"]);
  // The dashboard looks at the current financial year unless another period (or
  // "all", kept in the URL as period=all) is chosen.
  const effective = React.useMemo(
    () => ({ ...filter, period: filter.period === "all" ? undefined : (filter.period ?? fy?.id) }),
    [filter, fy?.id]
  );
  const onFilter = (f: typeof filter) => setFilter({ ...f, period: f.period ?? "all" });
  const by = extras.by || "owner";
  const pipeline = usePipeline(effective, by);
  const targets = useTargets(fy?.id, "Published");
  const drill = useDrill(effective);
  const currency = cfg?.settings.base_currency ?? "INR";

  if (config.isError)
    return (
      <ScreenState>
        <QueryErrorState error={config.error} onRetry={() => config.refetch()} />
      </ScreenState>
    );

  const target = headlineTarget(targets.data ?? [], extras.target);
  const quarters = fy ? fyQuarters(fy) : [];
  const today = todayIso();
  const qi = quarters.findIndex((q) => q.start <= today && today <= q.end);
  const a = target?.achievement;
  const tDrill = (status: "won" | "open", period?: string) =>
    target && drill({ ...targetToFilter(target), status, period: period ?? target.fy_id, quarter: undefined, stage_id: undefined, search: undefined });

  return (
    <PageShell
      crumbs={[{ label: "Home" }]}
      title={`Welcome back${user ? `, ${user.full_name.split(" ")[0]}` : ""}`}
      subtitle={`${fy?.label ?? ""} · amounts in ${currency} · pipeline is a bookings forecast, not revenue recognition`}
    >
      <OpportunityFilterBar filter={effective} onChange={onFilter} showSearch={false} />

      <h2 className="mb-3 text-lg font-bold text-slate-900">Target achievement</h2>
      {targets.isPending ? (
        <LoadingState />
      ) : !target || !a ? (
        <div className="mb-6">
          <EmptyState>
            No published targets for this year. <Link href="/planning" className="font-semibold text-[#1a6fc4] hover:underline">Plan one →</Link>
          </EmptyState>
        </div>
      ) : (
        <div className="mb-8">
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <NativeSelect aria-label="Target" value={target.id} onChange={(e) => setExtras({ target: e.target.value })} wrapperClassName="w-96">
              {(targets.data ?? []).map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} — {t.scope_label}
                </option>
              ))}
            </NativeSelect>
            <Link href={`/planning?target=${target.id}`} className="text-sm font-semibold text-[#1a6fc4] hover:underline">
              Open in planning
            </Link>
          </div>
          <KpiRow>
            <KpiTile tone="slate" label="Annual target" value={formatMoney(target.annual, currency)} sub={target.scope_label} />
            <KpiTile
              tone="slate"
              label={qi >= 0 ? `Q${qi + 1} target` : "Quarter target"}
              value={qi >= 0 ? formatMoney(target.quarters[qi], currency) : "—"}
              sub={qi >= 0 ? `Booked ${formatMoney(a.won_by_quarter[qi], currency)}` : "Today is outside this FY"}
              onClick={qi >= 0 ? () => tDrill("won", quarters[qi].key) : undefined}
            />
            <KpiTile tone="green" label="Booked (won)" value={formatMoney(a.won, currency)} sub={<span className="block pt-1"><ProgressBar pct={a.pct} /></span>} onClick={() => tDrill("won")} />
            <KpiTile tone="violet" label="Achieved" value={formatPct(a.pct)} sub={`Remaining ${formatMoney(a.remaining, currency)}`} />
          </KpiRow>
          <div className="grid gap-6 xl:grid-cols-3">
            <Card title="Quarterly target vs booked vs pipeline" className="xl:col-span-2">
              <TargetQuarterChart
                targets={target.quarters}
                won={a.won_by_quarter}
                open={a.open_by_quarter}
                labels={quarters.map((q) => q.label.split(" ")[0])}
                currency={currency}
                onDrill={(q, status) => tDrill(status, quarters[q]?.key)}
              />
            </Card>
            <Card title="Pipeline vs remaining target">
              <div className="space-y-4">
                <Figure label="Remaining to book" value={formatMoney(a.remaining, currency)} />
                <Figure label="Open pipeline in FY" value={formatMoney(a.open, currency)} onClick={() => tDrill("open")} />
                <Figure label="Weighted pipeline in FY" value={formatMoney(a.weighted, currency)} />
                <Figure
                  label="Coverage (open ÷ remaining)"
                  value={a.coverage === null ? "Target met" : `${a.coverage.toFixed(1)}×`}
                  tone={a.coverage === null || a.coverage >= 3 ? "good" : a.coverage >= 1.5 ? "warn" : "bad"}
                />
              </div>
            </Card>
          </div>
        </div>
      )}

      <h2 className="mb-3 text-lg font-bold text-slate-900">Pipeline</h2>
      {pipeline.isError ? (
        <QueryErrorState error={pipeline.error} onRetry={() => pipeline.refetch()} />
      ) : pipeline.isPending ? (
        <LoadingState />
      ) : (
        <>
          <PipelineKpis data={pipeline.data} currency={currency} drill={drill} />
          <StageAndQuarterCards data={pipeline.data} currency={currency} drill={drill} />
          <div className="mb-6 grid gap-6 xl:grid-cols-2">
            <Card title="Needs attention" subtitle="Open deals overdue, closing within 14 days, or without a close date">
              <DealList deals={pipeline.data.attention} currency={currency} empty="Nothing needs attention." />
            </Card>
            <Card
              title="Biggest open deals"
              actions={
                <button type="button" onClick={() => drill({ status: "open" })} className="text-xs font-semibold text-[#1a6fc4] hover:underline">
                  View all
                </button>
              }
            >
              <DealList deals={pipeline.data.top_open} currency={currency} empty="No open deals." />
            </Card>
          </div>
          <BreakdownCard data={pipeline.data} currency={currency} by={by} onBy={(b) => setExtras({ by: b })} drill={drill} />
        </>
      )}
    </PageShell>
  );
}

function Figure({ label, value, onClick, tone }: { label: string; value: string; onClick?: () => void; tone?: "good" | "warn" | "bad" }) {
  const color = tone === "good" ? "text-emerald-700" : tone === "warn" ? "text-amber-700" : tone === "bad" ? "text-red-700" : "text-slate-900";
  const content = (
    <>
      <span className="text-sm text-slate-500">{label}</span>
      <span className={`text-lg font-bold tabular-nums ${color}`}>{value}</span>
    </>
  );
  return onClick ? (
    <button type="button" onClick={onClick} className="flex w-full items-center justify-between rounded-lg px-2 py-1 hover:bg-slate-50">
      {content}
    </button>
  ) : (
    <div className="flex items-center justify-between px-2 py-1">{content}</div>
  );
}
