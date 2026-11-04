"use client";

import { LoadingState, PageShell } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { useUrlFilter, type UrlFilter } from "@/hooks/use-url-filter";
import {
  exportReport,
  usePipelineDashboard,
  type Kpi,
  type PipelineDashboard,
  type PipelineSort,
} from "@/lib/api/analytics";
import { useSalesStructure } from "@/lib/api/sales-structure";
import { formatMoney } from "@/lib/money";
import { usePageBanner } from "@/stores/page-banner";
import { AttentionCard } from "./pipeline/attention-card";
import { ForecastHero } from "./pipeline/forecast-hero";
import { OpportunityTable } from "./pipeline/opportunity-table";
import {
  BarRows,
  GROSS_WEIGHTED_LEGEND,
  DashboardActions,
  Legend,
  Panel,
  monYear,
  opportunities,
} from "./shared/parts";
import {
  DashboardFilterBar,
  type FilterChip,
} from "./shared/dashboard-filter-bar";
import { PipelineKpis } from "./pipeline/pipeline-kpis";
import { QuarterChart } from "./pipeline/quarter-chart";

export function kpiValue(k: Kpi): string {
  if (k.value === null) return "N/A";
  if (k.kind === "count") return String(k.value);
  if (k.kind === "pct") return `${k.value.toFixed(1)}%`;
  return formatMoney(k.value);
}

const DAY = 86_400_000;

function progress(d: PipelineDashboard): string | null {
  if (!d.hero.is_current) return null;
  const start = Date.parse(d.hero.start);
  const week = Math.floor((Date.now() - start) / (7 * DAY)) + 1;
  const weeks = Math.ceil((Date.parse(d.hero.end) - start + DAY) / (7 * DAY));
  return `${d.hero.label.split(" ")[0]} in progress, week ${Math.min(week, weeks)} of ${weeks}`;
}

const AGEING_LABEL: Record<string, string> = {
  "0-30": "0–30 days",
  "31-60": "31–60 days",
  "61-90": "61–90 days",
  "90+": "Over 90 days",
};

// Chips for the keys that only narrow the opportunity list.
function listChips(
  filter: UrlFilter,
  patch: (c: UrlFilter) => void,
  stageName?: string,
): FilterChip[] {
  const chips: FilterChip[] = [];
  if (filter.stage)
    chips.push({
      key: "stage",
      label: `Stage: ${stageName ?? "selected"}`,
      clear: () => patch({ stage: "" }),
    });
  if (filter.ageing)
    chips.push({
      key: "ageing",
      label: `In stage: ${AGEING_LABEL[filter.ageing] ?? filter.ageing}`,
      clear: () => patch({ ageing: "" }),
    });
  if (filter.attn)
    chips.push({
      key: "attn",
      label: "Needs attention only",
      clear: () => patch({ attn: "" }),
    });
  if (filter.long)
    chips.push({
      key: "long",
      label: "Open over 90 days",
      clear: () => patch({ long: "" }),
    });
  return chips;
}

const scrollToList = () =>
  document
    .getElementById("pipeline-opps")
    ?.scrollIntoView({ behavior: "smooth", block: "start" });

/** Sales Pipeline & Forecast Dashboard: open pipeline, the quarter forecast against target and the
 *  opportunity list behind every figure. `stage`, `ageing`, `attn`, `long`, `sort` and `skip` in the URL only
 *  narrow the list; the other keys are the shared dashboard filters. */
export function PipelineDashboardView() {
  const { filter, setFilter } = useUrlFilter();
  const data = usePipelineDashboard(filter);
  const banner = usePageBanner();
  const d = data.data;
  // Any filter change goes back to the first page of the list; only paging sets `skip`.
  const apply = (next: UrlFilter) => setFilter({ ...next, skip: "" });
  const patch = (changes: UrlFilter) =>
    setFilter({ ...filter, skip: "", ...changes });

  const subtitle = d
    ? [
        "Open opportunities",
        `${d.period_label} (${monYear(d.period_start)} – ${monYear(d.period_end)})`,
        d.reporting_currency,
        progress(d),
      ]
        .filter(Boolean)
        .join(" · ")
    : undefined;

  return (
    <PageShell
      crumbs={[{ label: "Dashboards" }, { label: "Sales Pipeline & Forecast" }]}
      title="Sales Pipeline & Forecast"
      subtitle={subtitle}
      actions={
        <DashboardActions
          updatedAt={data.dataUpdatedAt}
          onExport={() =>
            exportReport("open-pipeline", filter).then(
              () => banner.showSuccess("Pipeline exported."),
              () => banner.showError("Could not export the pipeline."),
            )
          }
        />
      }
    >
      <DashboardFilterBar
        filter={filter}
        onChange={apply}
        currentQuarter={
          d ? d.quarters.findIndex((q) => q.is_current) + 1 || null : null
        }
        quarterLabel="Close quarter"
        quarterChip="Close"
        primary="owner"
        listChips={listChips(
          filter,
          patch,
          d?.funnel.find((b) => b.key === filter.stage)?.label,
        )}
      />
      {data.isLoading ? (
        <LoadingState />
      ) : data.isError || !d ? (
        <QueryErrorState error={data.error} onRetry={() => data.refetch()} />
      ) : (
        <Body d={d} filter={filter} patch={patch} />
      )}
    </PageShell>
  );
}

function Body({
  d,
  filter,
  patch,
}: {
  d: PipelineDashboard;
  filter: UrlFilter;
  patch: (changes: UrlFilter) => void;
}) {
  const teams = useSalesStructure().data?.teams ?? [];
  const k = Object.fromEntries(d.kpis.map((x) => [x.key, x.value]));
  const teamTotal = d.by_team.reduce((s, b) => s + b.value, 0) || 1;
  const toggle = (key: string, value: string) =>
    patch({ [key]: filter[key] === value ? "" : value });
  const toList = (changes: UrlFilter) => {
    patch(changes);
    scrollToList();
  };
  const stageLabel = d.funnel.find((b) => b.key === filter.stage)?.label;
  const description = filter.attn
    ? "Only opportunities that need attention"
    : filter.long
      ? "Only opportunities open more than 90 days"
      : [
          stageLabel && `Stage ${stageLabel}`,
          filter.ageing && `${filter.ageing} days in stage`,
        ]
          .filter(Boolean)
          .join(" · ") || "All open opportunities matching the filters";

  return (
    <div className="flex flex-col gap-5">
      <div className="grid gap-4 xl:grid-cols-3">
        <ForecastHero
          hero={d.hero}
          scopeLabel={teams.find((t) => t.id === filter.sales_team_id)?.name}
        />
        <PipelineKpis
          kpis={d.kpis}
          onShowAll={() =>
            toList({ stage: "", ageing: "", attn: "", long: "" })
          }
          onSortByValue={() => toList({ sort: "value" })}
          onShowOver90={() =>
            toList({ stage: "", attn: "", ageing: "", long: "1" })
          }
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel
          aria-label="Pipeline by stage"
          title="Pipeline by stage"
          subtitle="Gross and weighted value · select a stage to filter the list"
          actions={<Legend items={GROSS_WEIGHTED_LEGEND} />}
        >
          <BarRows
            rows={d.funnel.map((b) => ({
              key: b.key,
              // Real funnel codes (L3 → L1; L0 = Closed Won, shown in the forecast card).
              label: b.funnel_code ? `${b.funnel_code} ${b.label}` : b.label,
              meta: [
                opportunities(b.count),
                b.probability != null && `${b.probability}%`,
              ]
                .filter(Boolean)
                .join(" · "),
              gross: b.value,
              weighted: b.weighted,
            }))}
            selected={filter.stage}
            onPick={(key) => toggle("stage", key)}
          />
          <div className="mt-3 flex justify-between border-t border-line pt-2.5 text-[13px] tabular-nums">
            <span className="text-ink-muted">
              {opportunities(Number(k.open ?? 0), "open")}
            </span>
            <span>
              <b>{formatMoney(k.pipeline)}</b> gross ·{" "}
              <b className="text-brand">{formatMoney(k.weighted)}</b> weighted
            </span>
          </div>
        </Panel>
        <QuarterChart
          quarters={d.quarters}
          selected={filter.quarter ? Number(filter.quarter) : null}
          onPick={(q) => toggle("quarter", String(q))}
          noCloseDate={d.no_close_date}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
        <Panel
          aria-label="Pipeline by sales team"
          title="Pipeline by sales team"
          subtitle="Share of open pipeline · select a team to filter"
        >
          <BarRows
            rows={d.by_team.map((b) => ({
              key: b.key,
              label: b.label,
              meta: `${opportunities(b.count)} · ${Math.round((b.value / teamTotal) * 100)}% of pipeline`,
              gross: b.value,
              weighted: b.weighted,
            }))}
            selected={filter.sales_team_id}
            onPick={(key) => toggle("sales_team_id", key)}
            canPick={(r) => Boolean(r.key)}
          />
        </Panel>
        <Panel
          aria-label="Pipeline ageing"
          title="Pipeline ageing"
          subtitle="Days in the current stage · select to filter the list"
        >
          <BarRows
            rows={d.ageing.map((b) => ({
              key: b.key,
              label: b.label,
              meta: opportunities(b.count),
              gross: b.value,
              weighted: b.weighted,
            }))}
            selected={filter.ageing}
            onPick={(key) => {
              toggle("ageing", key);
              scrollToList();
            }}
          />
        </Panel>
        <AttentionCard
          rows={d.attention}
          count={d.attention_count}
          onViewAll={() =>
            toList({ attn: "1", stage: "", ageing: "", long: "" })
          }
        />
      </div>

      <OpportunityTable
        filter={filter}
        subStageId={filter.stage || undefined}
        ageing={filter.ageing || undefined}
        attention={Boolean(filter.attn)}
        longOpen={Boolean(filter.long)}
        sort={(filter.sort as PipelineSort) || "value"}
        skip={Number(filter.skip) || 0}
        description={description}
        listDrill={d.list_drill}
        onSort={(sort) => patch({ sort })}
        onPage={(skip) => patch({ skip: String(skip) })}
      />

      <p className="text-xs text-ink-muted">
        Weighted value = value × probability. Forecast categories come from the
        stage&apos;s funnel code: Commit = L1, Best case = L2, Pipeline = L3.
        Forecast = Closed Won in the quarter + Commit. {d.target_note} Needs
        attention = no next step, close date passed, more than 30 days in the
        stage or open more than 90 days.
      </p>
    </div>
  );
}
