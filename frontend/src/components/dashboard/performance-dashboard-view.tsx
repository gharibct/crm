"use client";

import { LoadingState, PageShell } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { useUrlFilter, type UrlFilter } from "@/hooks/use-url-filter";
import {
  exportReport,
  usePerformanceDashboard,
  type ClosedOutcome,
  type PerformanceDashboard,
} from "@/lib/api/analytics";
import { useSalesStructure } from "@/lib/api/sales-structure";
import { formatMoney, formatPct } from "@/lib/money";
import { usePageBanner } from "@/stores/page-banner";
import { AttainmentHero } from "./performance/attainment-hero";
import {
  AttainmentTable,
  type AttainmentBy,
} from "./performance/attainment-table";
import { CLOSED_LIST_ID, ClosedTable } from "./performance/closed-table";
import { QuarterTargetChart } from "./performance/quarter-target-chart";
import { LossReasonsCard, WonLostCard } from "./performance/win-loss-cards";
import { YearOnYearChart } from "./performance/year-on-year-chart";
import {
  DashboardFilterBar,
  type FilterChip,
} from "./shared/dashboard-filter-bar";
import { DashboardActions, KpiCard, monYear, scrollToId } from "./shared/parts";

/** Sales Performance Dashboard: Closed Won bookings against the applicable target, win / loss and the
 *  closed records behind them. `outcome`, `reason`, `by` and `skip` in the URL only drive the page's own
 *  cards and list; the other keys are the shared dashboard filters. */
export function PerformanceDashboardView() {
  const { filter, setFilter } = useUrlFilter();
  const data = usePerformanceDashboard(filter);
  const banner = usePageBanner();
  const d = data.data;
  // Any filter change goes back to the first page of the list; only paging sets `skip`.
  const apply = (next: UrlFilter) => setFilter({ ...next, skip: "" });
  const patch = (changes: UrlFilter) =>
    setFilter({ ...filter, skip: "", ...changes });

  const reasonLabel = d?.loss_reasons.find(
    (b) => b.key === filter.reason,
  )?.label;
  const chips: FilterChip[] = [];
  if (filter.outcome)
    chips.push({
      key: "outcome",
      label: `Outcome: ${filter.outcome === "won" ? "Won" : "Lost"}`,
      clear: () => patch({ outcome: "" }),
    });
  if (filter.reason)
    chips.push({
      key: "reason",
      label: `Loss reason: ${reasonLabel ?? "selected"}`,
      clear: () => patch({ reason: "" }),
    });
  const lostOnly = filter.outcome === "lost";

  return (
    <PageShell
      crumbs={[{ label: "Dashboards" }, { label: "Sales Performance" }]}
      title="Sales Performance"
      subtitle={
        d
          ? `Closed bookings vs target, win / loss · ${d.period_label} (${monYear(d.period_start)} – ${monYear(d.period_end)}) · ${d.reporting_currency}`
          : undefined
      }
      actions={
        <DashboardActions
          updatedAt={data.dataUpdatedAt}
          onExport={() =>
            exportReport(lostOnly ? "closed-lost" : "closed-won", filter).then(
              () =>
                banner.showSuccess(
                  lostOnly
                    ? "Closed Lost analysis exported."
                    : "Closed Won bookings exported.",
                ),
              () => banner.showError("Could not export the report."),
            )
          }
        />
      }
    >
      <DashboardFilterBar
        filter={filter}
        onChange={apply}
        currentQuarter={
          d ? d.quarterly.findIndex((q) => q.is_current) + 1 || null : null
        }
        quarterLabel="Period"
        quarterChip="Period"
        primary="geography"
        listChips={chips}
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
  d: PerformanceDashboard;
  filter: UrlFilter;
  patch: (changes: UrlFilter) => void;
}) {
  const teams = useSalesStructure().data?.teams ?? [];
  const k = Object.fromEntries(d.kpis.map((x) => [x.key, x.value]));
  const toggle = (key: string, value: string) =>
    patch({ [key]: filter[key] === value ? "" : value });
  const toList = (changes: UrlFilter) => {
    patch(changes);
    scrollToId(CLOSED_LIST_ID);
  };
  const by: AttainmentBy = filter.by === "people" ? "people" : "teams";
  const scope =
    teams.find((t) => t.id === filter.sales_team_id)?.name ?? "All teams";
  const wonDrill = d.won_lost.find((b) => b.key === "won")?.drill ?? {};

  return (
    <div className="flex flex-col gap-5">
      <div className="grid gap-4 xl:grid-cols-3">
        <AttainmentHero d={d} scopeLabel={scope} />
        <div className="grid min-w-0 grid-cols-2 gap-4">
          <KpiCard
            label="Won"
            value={String(k.won ?? 0)}
            sub={`${formatMoney(k.booked)} booked`}
            onClick={() => toList({ outcome: "won", reason: "" })}
          />
          <KpiCard
            label="Lost"
            value={String(k.lost ?? 0)}
            sub={`${formatMoney(k.lost_value)} lost value`}
            onClick={() => toList({ outcome: "lost" })}
            alert={Boolean(k.lost)}
          />
          <KpiCard
            label="Win rate"
            value={k.win_rate == null ? "N/A" : formatPct(k.win_rate)}
            sub={
              k.win_rate_value == null
                ? "No closures yet"
                : `By value ${formatPct(k.win_rate_value)}`
            }
          />
          <KpiCard
            label="Avg deal size"
            value={formatMoney(k.avg_deal)}
            sub={`Largest win ${formatMoney(k.largest_win)}`}
          />
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <QuarterTargetChart
          quarters={d.quarterly}
          selected={filter.quarter ? Number(filter.quarter) : null}
          onPick={(q) => toggle("quarter", String(q))}
        />
        <YearOnYearChart d={d} />
      </div>

      <AttainmentTable
        by={by}
        onBy={(next) => patch({ by: next === "people" ? "people" : "" })}
        teams={d.by_team}
        people={d.by_salesperson}
        pace={
          k.target && d.expected_to_date !== null
            ? d.expected_to_date / k.target
            : d.elapsed_pct / 100
        }
        periodLabel={d.period_label}
        selected={by === "teams" ? filter.sales_team_id : filter.owner_id}
        onPick={(key) =>
          toggle(by === "teams" ? "sales_team_id" : "owner_id", key)
        }
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <WonLostCard
          buckets={d.won_lost}
          periodLabel={d.period_label}
          onPick={(o) =>
            toList({ outcome: filter.outcome === o ? "" : o, reason: "" })
          }
        />
        <LossReasonsCard
          reasons={d.loss_reasons}
          periodLabel={d.period_label}
          selected={filter.reason}
          onPick={(key) =>
            toList(
              filter.reason === key
                ? { reason: "" }
                : { reason: key, outcome: "lost" },
            )
          }
        />
      </div>

      <ClosedTable
        filter={filter}
        outcome={(filter.outcome as ClosedOutcome) || undefined}
        lossReasonId={filter.reason || undefined}
        skip={Number(filter.skip) || 0}
        periodLabel={d.period_label}
        closedDrill={wonDrill}
        onOutcome={(o) =>
          patch({ outcome: o, reason: o === "won" ? "" : filter.reason })
        }
        onPage={(skip) => patch({ skip: String(skip) })}
      />

      <p className="text-xs text-ink-muted">
        {d.target_note} Without a target for the exact filters, the target rolls
        up from the teams, salespeople or regions underneath. Expected by today
        = each quarter&apos;s target × the share of that quarter elapsed. Win
        rate = won ÷ (won + lost); by value uses Closed Won and Closed Lost
        value.
      </p>
    </div>
  );
}
