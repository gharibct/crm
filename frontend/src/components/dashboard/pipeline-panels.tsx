"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { Segmented } from "@/components/forms/form-primitives";
import { Card, KpiRow, KpiTile } from "@/components/shared/page-shell";
import type { PipelineAnalytics } from "@/lib/api/analytics";
import { activeDimensions, useConfig } from "@/lib/api/config";
import { opportunitiesHref, type OppFilter } from "@/lib/api/opportunities";
import { formatDayMonYear } from "@/lib/format-date";
import { formatMoney } from "@/lib/money";
import { BreakdownChart, QuarterChart, StageChart } from "./charts";

/** Turns a figure into the filtered opportunity list behind it. */
export function useDrill(base: OppFilter) {
  const router = useRouter();
  return React.useCallback(
    (patch: Partial<OppFilter>) =>
      router.push(opportunitiesHref({ ...base, ...patch, dims: { ...base.dims, ...(patch.dims ?? {}) } })),
    [base, router]
  );
}

export function PipelineKpis({ data, currency, drill }: { data: PipelineAnalytics; currency: string; drill: (p: Partial<OppFilter>) => void }) {
  const s = data.summary;
  return (
    <KpiRow>
      <KpiTile tone="blue" label="Open pipeline" value={formatMoney(s.open_value, currency)} sub={`${s.open_count} open deals`} onClick={() => drill({ status: "open" })} />
      <KpiTile
        tone="amber"
        label="Weighted pipeline"
        value={formatMoney(s.weighted_value, currency)}
        sub={`${s.open_value ? Math.round((s.weighted_value / s.open_value) * 100) : 0}% of open value`}
        onClick={() => drill({ status: "open" })}
      />
      <KpiTile tone="green" label="Won bookings" value={formatMoney(s.won_value, currency)} sub={`${s.won_count} won · ${s.lost_count} lost`} onClick={() => drill({ status: "won" })} />
      <KpiTile tone="violet" label="Avg. open deal" value={formatMoney(s.open_count ? s.open_value / s.open_count : 0, currency)} sub="Open value ÷ open deals" />
    </KpiRow>
  );
}

export function StageAndQuarterCards({ data, currency, drill }: { data: PipelineAnalytics; currency: string; drill: (p: Partial<OppFilter>) => void }) {
  return (
    <div className="mb-6 grid gap-6 xl:grid-cols-2">
      <Card title="Pipeline by stage" subtitle="Open value and weighted value; click a bar to see its deals">
        <StageChart data={data.by_stage} currency={currency} onDrill={(stageId) => drill({ stage_id: stageId, status: "open" })} />
      </Card>
      <Card title="By close quarter" subtitle="Open deals by expected close; won deals by actual closure">
        <QuarterChart data={data.by_quarter} currency={currency} onDrill={(quarter, status) => drill({ quarter, status })} />
      </Card>
    </div>
  );
}

/** The "by" options: every active dimension, then salesperson and org unit. */
export function useBreakdownOptions() {
  const config = useConfig();
  return React.useMemo(
    () => [
      ...activeDimensions(config.data).map((d) => ({ value: d.id, label: d.name })),
      { value: "owner", label: "Salesperson" },
      { value: "unit", label: "Org unit" },
    ],
    [config.data]
  );
}

export function BreakdownCard({
  data,
  currency,
  by,
  onBy,
  drill,
}: {
  data: PipelineAnalytics;
  currency: string;
  by: string;
  onBy: (by: string) => void;
  drill: (p: Partial<OppFilter>) => void;
}) {
  const options = useBreakdownOptions();
  const onDrill = (key: string, status: "open" | "won") => {
    if (by === "owner") drill({ owner_id: key, status });
    else if (by === "unit") drill({ org_unit_id: key, status });
    else if (key !== "none") drill({ dims: { [by]: key }, status });
  };
  return (
    <Card
      title="Who and what contributes?"
      subtitle="Open pipeline and won bookings by dimension, salesperson or org unit; click a bar to drill down"
    >
      <div className="mb-4 overflow-x-auto">
        <Segmented options={options} value={by} onChange={onBy} className="h-9" />
      </div>
      <BreakdownChart data={data.breakdown} currency={currency} onDrill={onDrill} />
    </Card>
  );
}

const REASON_LABEL = { overdue: "Overdue", no_close_date: "No close date", closing_soon: "Closing soon" } as const;

export function DealList({ deals, currency, empty }: { deals: PipelineAnalytics["top_open"]; currency: string; empty: string }) {
  if (!deals.length) return <p className="py-6 text-center text-sm text-slate-500">{empty}</p>;
  return (
    <ul className="divide-y divide-slate-100">
      {deals.map((d) => (
        <li key={d.id}>
          <Link href={`/opportunities/${d.id}`} className="flex items-center gap-3 px-2 py-2.5 hover:bg-slate-50">
            <span className="size-2.5 shrink-0 rounded-full" style={{ background: d.stage_color }} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold text-slate-800">{d.name}</span>
              <span className="block truncate text-xs text-slate-500">
                {d.code} · {d.account_name} · {d.owner_name}
              </span>
            </span>
            <span className="text-right">
              <span className="block text-sm font-semibold text-slate-900 tabular-nums">{formatMoney(d.value_base, currency)}</span>
              <span className={d.reason === "overdue" ? "block text-xs font-semibold text-red-600" : "block text-xs text-slate-500"}>
                {d.reason ? REASON_LABEL[d.reason] : d.stage_name}
                {d.expected_close_date ? ` · ${formatDayMonYear(d.expected_close_date)}` : ""}
              </span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
