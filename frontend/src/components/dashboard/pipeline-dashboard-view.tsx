"use client";

import * as React from "react";

import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { NO_PEOPLE, useMeasureFilter } from "@/hooks/use-measure-filter";
import { useL0xHint } from "@/lib/funnel-levels";
import type { UrlFilter } from "@/hooks/use-url-filter";
import {
  exportReport,
  MEASURE_LABELS,
  usePipelineDashboard,
  type Bucket,
  type Measure,
  type PipelineDashboard,
  type PipelineSort,
} from "@/lib/api/analytics";
import { formatMoney } from "@/lib/money";
import { usePageBanner } from "@/stores/page-banner";
import { DrillPanel } from "./pipeline/drill-panel";
import { ForecastHero } from "./pipeline/forecast-hero";
import { OpportunityTable, type TableTab } from "./pipeline/opportunity-table";
import { PipelineHeader } from "./pipeline/pipeline-header";
import { AgeDots, PipelineMix, OwnerGeoCard } from "./pipeline/pipeline-now";
import { ProgressCard } from "./pipeline/progress-card";
import { QuarterChart } from "./pipeline/quarter-chart";
import { Empty, ZoneHead, drillOf, plural, type Drill } from "./pipeline/ui";
import { DashboardToolbar } from "./shared/dashboard-toolbar";
import { monYear } from "./shared/parts";

const DAY = 86_400_000;
const TABS: TableTab[] = ["all", "attn", "long"];

function progress(d: PipelineDashboard): string | null {
  const cur = d.quarters.find((q) => q.is_current);
  if (!cur) return null;
  const start = Date.parse(cur.start);
  const week = Math.floor((Date.now() - start) / (7 * DAY)) + 1;
  const weeks = Math.ceil((Date.parse(cur.end) - start + DAY) / (7 * DAY));
  return `${cur.label.split(" ")[0]} in progress, week ${Math.min(week, weeks)} of ${weeks}`;
}

const fyLabelOf = (d: PipelineDashboard) => d.quarters[0]?.label.replace(/^Q1\s*/, "") ?? d.period_label;

/** Sales Pipeline & Forecast (UX blue-glass redesign, pipeline.html): greeting header with the open-pipeline
 *  KPIs (above the filter row, so a snapshot of every open deal: no filter applies), one filter row, then three
 *  zones that follow it: 1 Target & forecast (the quarter against its target), 2 Pipeline now and 3 Deals to act
 *  on (the open deals in the filters, with revenue in the selected quarter / year, or Older / Not scheduled / All dates; revenue dates since 2026-12-02).
 *  Every chart mark opens the deals behind it in the drill-down panel without touching the filters. `tab`,
 *  `sort` and `skip` in the URL drive the table.
 *  `measure` (decision 2026-12-11) is fixed by the route: Sales Analysis counts whole deal values at their expected
 *  close dates against Sales targets; Revenue Analysis counts revenue rows at their dates against Revenue targets. */
export function PipelineDashboardView({ measure }: { measure: Measure }) {
  const { filter, setFilter } = useMeasureFilter(measure, NO_PEOPLE);
  const data = usePipelineDashboard(filter);
  const l0xHint = useL0xHint(measure);
  const banner = usePageBanner();
  const d = data.data;
  const [drill, setDrill] = React.useState<Drill | null>(null);
  const closeDrill = React.useCallback(() => setDrill(null), []);
  const toggle = (next: Drill) => setDrill((cur) => (cur?.id === next.id ? null : next));
  // Any filter change goes back to the first table page and closes the panel (its numbers would be stale).
  const apply = (next: UrlFilter) => {
    setDrill(null);
    setFilter({ ...next, skip: "" });
  };
  const patch = (changes: UrlFilter) => setFilter({ ...filter, ...changes });

  const meta = d
    ? [
        "Open opportunities",
        `${fyLabelOf(d)} (${monYear(d.quarters[0].start)} – ${monYear(d.quarters[3].end)})`,
        d.reporting_currency,
        // The header sits above the filter row, so no filter applies to it (decision 2026-11-24).
        "All close dates",
        progress(d),
      ]
        .filter(Boolean)
        .join(" · ")
    : "Open opportunities";

  const k = Object.fromEntries((d?.kpis ?? []).map((x) => [x.key, x])) ;
  const over90 = k.over90;

  return (
    <main className="min-w-0 flex-1 px-4 pb-10 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-[1400px]">
        <PipelineHeader
          eyebrow={`${MEASURE_LABELS[measure]} analysis · ${MEASURE_LABELS[measure]} pipeline`}
          d={d}
          meta={meta}
          updatedAt={data.dataUpdatedAt}
          over90On={drill?.id === "long"}
          onOver90={() =>
            over90 &&
            toggle({
              id: "long",
              kind: "Pipeline health",
              title: "Open over 90 days",
              count: over90.value ?? 0,
              value: null,
              weighted: null,
              params: { long_open: true },
              unfiltered: true, // a header KPI: the filter row doesn't apply
              href: over90.drill,
            })
          }
        />
        <DashboardToolbar
          categories
          closeChoices
          filter={filter}
          onChange={apply}
          currentQuarter={d ? d.quarters.findIndex((q) => q.is_current) + 1 || null : null}
          onExport={() =>
            exportReport("open-pipeline", filter).then(
              () => banner.showSuccess("Pipeline exported."),
              () => banner.showError("Could not export the pipeline."),
            )
          }
        />
        {data.isLoading ? (
          <LoadingState />
        ) : data.isError || !d ? (
          <QueryErrorState error={data.error} onRetry={() => data.refetch()} />
        ) : (
          <Body d={d} filter={filter} patch={patch} reset={() => apply({})} drill={drill} toggle={toggle} l0xHint={l0xHint} />
        )}
      </div>
      {d ? <DrillPanel drill={drill} filter={filter} d={d} onClose={closeDrill} /> : null}
    </main>
  );
}

function Body({
  d,
  filter,
  patch,
  reset,
  drill,
  toggle,
  l0xHint,
}: {
  d: PipelineDashboard;
  filter: UrlFilter;
  patch: (changes: UrlFilter) => void;
  reset: () => void;
  drill: Drill | null;
  toggle: (d: Drill) => void;
  l0xHint: string;
}) {
  // Below the filter row: the filtered totals, never the header's snapshot KPIs.
  const view = d.in_view;
  const open = view.count;
  const fyLabel = fyLabelOf(d);
  const unit = d.hero.span === "year" ? "year" : "quarter";
  const heroWhen = d.hero.is_past ? `closed ${unit}` : d.hero.is_current ? `current ${unit}` : `upcoming ${unit}`;
  // A quarter reads "Q3 FY 2026-27"; the full year (no quarter chosen) just the FY label.
  const heroScope = d.hero.span === "year" ? fyLabel : `${d.hero.label.split(" ")[0]} ${fyLabel}`;
  const sel = (type: string) => (drill?.id.startsWith(`${type}:`) ? drill.id.slice(type.length + 1) : null);
  const tab: TableTab = TABS.includes(filter.tab as TableTab) ? (filter.tab as TableTab) : "all";

  const empty = (
    <Empty>
      No open opportunities match these filters.{" "}
      <button type="button" onClick={reset} className="font-medium text-link hover:underline">
        Reset filters
      </button>
    </Empty>
  );

  const summary =
    tab === "all"
      ? `${formatMoney(view.value)} gross · ${formatMoney(view.weighted)} weighted`
      : plural(tab === "attn" ? d.attention_count : view.over90, "deal");

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      <ZoneHead
        title="Target & forecast"
        scope={`${heroScope} · ${heroWhen} · bookings, targets and open revenue in the ${unit}`}
      />
      <ForecastHero hero={d.hero} l0xHint={l0xHint} className="lg:col-span-6 xl:col-span-4" />
      <ProgressCard hero={d.hero} className="lg:col-span-6 xl:col-span-3" />
      <QuarterChart
        className="lg:col-span-12 xl:col-span-5"
        quarters={d.quarters}
        selected={sel("quarter") ? Number(sel("quarter")) : null}
        noCloseDate={d.no_close_date}
        outsideFy={d.outside_fy}
        fyLabel={fyLabel}
        l0xHint={l0xHint}
        onPick={(n) => {
          const x = d.quarters[n - 1];
          toggle({
            id: `quarter:${n}`,
            kind: "Quarterly forecast",
            title: `Closing in ${x.label}`,
            count: x.count,
            value: x.commit + x.best_case + x.pipeline,
            weighted: x.weighted,
            // A quarter drill is about that quarter of the year shown, whatever the page's close choice.
            filter: { quarter: String(n), close: "" },
            href: x.drill,
            extra: "quarter",
            quarter: n,
          });
        }}
      />

      <ZoneHead title="Pipeline now" scope={`Open opportunities ${d.close_label} · ${plural(open, "deal")}`} />
      <div className="flex min-w-0 flex-col gap-4 lg:col-span-7">
        <PipelineMix
          buckets={d.by_category}
          selected={sel("code")}
          empty={empty}
          onPick={(b: Bucket) =>
            toggle(
              drillOf("code", b, "Pipeline mix", `${b.label} · ${b.funnel_code}`, {
                params: { funnel_code: b.funnel_code ?? undefined },
                extra: "stages",
              }),
            )
          }
        />
        <AgeDots
          buckets={d.ageing}
          selected={sel("age")}
          empty={empty}
          onPick={(b) => toggle(drillOf("age", b, "Pipeline ageing", `${b.label} in stage`, { params: { ageing: b.key } }))}
        />
      </div>
      <OwnerGeoCard
        className="lg:col-span-5"
        owners={d.by_owner}
        geographies={d.by_geography}
        selected={drill?.id ?? null}
        empty={empty}
        onOwner={(b) => toggle(drillOf("owner", b, "Sales owner", b.label, { filter: { owner_id: b.key } }))}
        onGeo={(b) =>
          toggle(drillOf("geo", b, "Geography", b.label, { filter: { geography_id: b.key, region_id: "" } }))
        }
      />

      <ZoneHead title="Deals to act on" scope="The records behind every number above" />
      <OpportunityTable
        filter={filter}
        tab={tab}
        counts={{ all: open, attn: d.attention_count, long: view.over90 }}
        sort={(filter.sort as PipelineSort) || "value"}
        skip={Number(filter.skip) || 0}
        summary={summary}
        tabDrill={{
          all: d.list_drill,
          attn: { ...d.list_drill, attention: "true" },
          long: view.over90_drill,
        }}
        stageProbability={Object.fromEntries(d.funnel.map((s) => [s.label, s.probability]))}
        onTab={(t) => patch({ tab: t === "all" ? "" : t, skip: "" })}
        onSort={(s) => patch({ sort: s === "value" ? "" : s, skip: "" })}
        onPage={(skip) => patch({ skip: skip ? String(skip) : "" })}
        onReset={reset}
      />

      <p className="col-span-full text-xs text-ink-muted">
        Weighted value = value × probability. Funnel levels come from the stage&apos;s funnel code. L0: Closed Won.
        L0-X: {l0xHint} L1: negotiation or contract. L2: proposal. L3: early stage. Forecast = L0 + L0-X booked in the quarter + L1. {d.target_note} Needs attention =
        no next step, close date passed, more than 30 days in the stage or open more than 90 days.
      </p>
    </div>
  );
}
