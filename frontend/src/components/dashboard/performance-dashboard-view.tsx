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
  usePerformanceDashboard,
  type ClosedSort,
  type Measure,
  type PerformanceDashboard,
} from "@/lib/api/analytics";
import { formatMoney } from "@/lib/money";
import { usePageBanner } from "@/stores/page-banner";
import { AttainmentHero } from "./performance/attainment-hero";
import { AttainmentTable } from "./performance/attainment-table";
import { ClosedTable, type ClosedTab } from "./performance/closed-table";
import { PerfDrillPanel } from "./performance/drill-panel";
import { PerformanceHeader } from "./performance/performance-header";
import { PerfProgressCard } from "./performance/progress-card";
import { BookingsByQuarter } from "./performance/quarter-chart";
import type { PerfDrill } from "./performance/types";
import { LossReasonsCard, WonLostCard } from "./performance/win-loss-cards";
import { DashboardToolbar } from "./shared/dashboard-toolbar";
import { Empty, ZoneHead, pct, plural } from "@/components/shared/glass-kit";
import { monYear } from "./shared/parts";

const DAY = 86_400_000;
const TABS: ClosedTab[] = ["all", "won", "lost"];

function progress(d: PerformanceDashboard): string | null {
  const cur = d.quarterly.find((q) => q.is_current);
  if (!cur) return null;
  const start = Date.parse(cur.start);
  const week = Math.floor((Date.now() - start) / (7 * DAY)) + 1;
  const weeks = Math.ceil((Date.parse(cur.end) - start + DAY) / (7 * DAY));
  return `${cur.label.split(" ")[0]} in progress, week ${Math.min(week, weeks)} of ${weeks}`;
}

/** Sales Performance (UX blue-glass redesign, performance.html): header with the win / loss KPIs, the shared
 *  filter row, then four zones: 1 Target attainment, 2 Win and loss, 3 Attainment by salesperson,
 *  4 Closed deals. Every mark opens its closed deals in the drill-down panel without touching the filters.
 *  `tab`, `sort` and `skip` in the URL drive the tables.
 *  The route fixes `measure` (decision 2026-12-11): Sales Performance books whole deal values at the actual close
 *  date against Sales targets; Revenue Performance books won revenue rows at their dates against Revenue targets. */
export function PerformanceDashboardView({ measure }: { measure: Measure }) {
  const { filter, setFilter } = useMeasureFilter(measure, NO_PEOPLE);
  const data = usePerformanceDashboard(filter);
  const l0xHint = useL0xHint(measure);
  const banner = usePageBanner();
  const d = data.data;
  const [drill, setDrill] = React.useState<PerfDrill | null>(null);
  const closeDrill = React.useCallback(() => setDrill(null), []);
  const toggle = (next: PerfDrill) => setDrill((cur) => (cur?.id === next.id ? null : next));
  const apply = (next: UrlFilter) => {
    setDrill(null);
    setFilter({ ...next, skip: "" });
  };
  const patch = (changes: UrlFilter) => setFilter({ ...filter, ...changes });
  const quarter = filter.quarter ? Number(filter.quarter) : 0;
  const fyLabel = d?.quarterly[0]?.label.replace(/^Q1\s*/, "") ?? "";
  const meta = d
    ? [
        "Closed bookings vs target, win / loss",
        `${fyLabel} (${monYear(d.quarterly[0].start)} – ${monYear(d.quarterly[3].end)})`,
        d.reporting_currency,
        quarter ? `Q${quarter}` : "Full year",
        progress(d),
      ]
        .filter(Boolean)
        .join(" · ")
    : "Closed bookings vs target, win / loss";
  const tab: ClosedTab = TABS.includes(filter.tab as ClosedTab) ? (filter.tab as ClosedTab) : "all";

  const resultDrill = (r: "won" | "lost") => {
    const b = d?.won_lost.find((x) => x.key === r);
    toggle({ id: `result:${r}`, kind: "Win and loss", title: r === "won" ? "Won deals" : "Lost deals", outcome: r, href: b?.drill ?? {} });
  };

  return (
    <main className="min-w-0 flex-1 px-4 pb-10 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-[1400px]">
        <PerformanceHeader measure={MEASURE_LABELS[measure]} d={d} meta={meta} updatedAt={data.dataUpdatedAt} selected={drill?.id ?? null} onResult={resultDrill} />
        <DashboardToolbar
          filter={filter}
          onChange={apply}
          quarterLabel="Period"
          currentQuarter={d ? d.quarterly.findIndex((q) => q.is_current) + 1 || null : null}
          onExport={() =>
            exportReport(tab === "lost" ? "closed-lost" : "closed-won", filter).then(
              () => banner.showSuccess(tab === "lost" ? "Closed Lost analysis exported." : "Closed Won bookings exported."),
              () => banner.showError("Could not export the report."),
            )
          }
        />
        {data.isLoading ? (
          <LoadingState />
        ) : data.isError || !d ? (
          <QueryErrorState error={data.error} onRetry={() => data.refetch()} />
        ) : (
          <Body d={d} filter={filter} tab={tab} patch={patch} reset={() => apply({})} drill={drill} toggle={toggle} onResult={resultDrill} l0xHint={l0xHint} />
        )}
      </div>
      <PerfDrillPanel drill={drill} filter={filter} onClose={closeDrill} />
    </main>
  );
}

function Body({
  d,
  filter,
  tab,
  patch,
  reset,
  drill,
  toggle,
  onResult,
  l0xHint,
}: {
  d: PerformanceDashboard;
  filter: UrlFilter;
  tab: ClosedTab;
  patch: (changes: UrlFilter) => void;
  reset: () => void;
  drill: PerfDrill | null;
  toggle: (d: PerfDrill) => void;
  onResult: (r: "won" | "lost") => void;
  l0xHint: string;
}) {
  const k = Object.fromEntries(d.kpis.map((x) => [x.key, x.value])) as Record<string, number | null>;
  const quarter = filter.quarter ? Number(filter.quarter) : 0;
  const label = d.period_label;
  const nWon = k.won ?? 0;
  const nLost = k.lost ?? 0;
  const sel = (type: string) => (drill?.id.startsWith(`${type}:`) ? drill.id.slice(type.length + 1) : null);
  const wonDrill = d.won_lost.find((b) => b.key === "won")?.drill ?? {};
  const lostDrill = d.won_lost.find((b) => b.key === "lost")?.drill ?? {};
  const closedDrill = { ...wonDrill, state: "closed" };
  const figures = (booked: number, target: number | null): [string, string][] => [
    ["Booked", formatMoney(booked)],
    ["Target", target == null ? "N/A" : formatMoney(target)],
    ["Attainment", target ? `${pct(booked, target)}%` : "N/A"],
  ];
  const future = quarter && d.quarterly[quarter - 1] && !d.quarterly[quarter - 1].is_past && !d.quarterly[quarter - 1].is_current;

  const empty = (
    <Empty>
      {future ? `Q${quarter} has not started, so nothing has closed in it yet.` : "Nothing closed in this period for these filters."}{" "}
      <button type="button" onClick={reset} className="font-medium text-link hover:underline">
        Reset filters
      </button>
    </Empty>
  );
  const summary =
    tab === "won"
      ? `${formatMoney(k.booked)} won`
      : tab === "lost"
        ? `${formatMoney(k.lost_value)} lost`
        : `${formatMoney(k.booked)} won · ${formatMoney(k.lost_value)} lost`;

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      <ZoneHead title="Target attainment" scope={`${label} · L0 + L0-X bookings against target`} />
      <AttainmentHero d={d} l0xHint={l0xHint} className="lg:col-span-6 xl:col-span-4" />
      <PerfProgressCard d={d} className="lg:col-span-6 xl:col-span-3" />
      <BookingsByQuarter
        d={d}
        className="lg:col-span-12 xl:col-span-5"
        selected={sel("quarter") ? Number(sel("quarter")) : null}
        onPick={(n) => {
          const q = d.quarterly[n - 1];
          toggle({
            id: `quarter:${n}`,
            kind: "Bookings by quarter",
            title: `Booked in ${q.label}`,
            filter: { quarter: String(n) }, // about that quarter, whatever the period filter
            kpis: figures(q.value, q.target),
            href: { ...closedDrill, state: "won", booked_period: q.key },
          });
        }}
      />

      <ZoneHead title="Win and loss" scope={`Opportunities closed in ${label} · ${plural(nWon + nLost, "deal")}`} />
      <WonLostCard className="lg:col-span-6" buckets={d.won_lost} selected={sel("result")} onPick={onResult} empty={empty} />
      <LossReasonsCard
        className="lg:col-span-6"
        reasons={d.loss_reasons}
        selected={sel("reason")}
        onPick={(b) =>
          toggle({
            id: `reason:${b.key || "none"}`,
            kind: "Why we lost",
            title: b.label,
            outcome: "lost",
            lossReasonId: b.key || undefined,
            href: b.drill ?? lostDrill,
          })
        }
      />

      <ZoneHead title="Attainment by salesperson" scope={`${label} · each against their own target`} />
      <AttainmentTable
        people={d.by_salesperson}
        selected={drill?.id ?? null}
        empty={empty}
        onPick={(u) =>
          toggle({
            id: `person:${u.key}`,
            kind: "Salesperson",
            title: u.label,
            filter: { owner_id: u.key },
            kpis: figures(u.booked, u.target),
            href: { ...closedDrill, owner_id: u.key },
          })
        }
      />

      <ZoneHead title="Closed deals" scope="The records behind every number above" />
      <ClosedTable
        filter={filter}
        tab={tab}
        counts={{ all: nWon + nLost, won: nWon, lost: nLost }}
        summary={summary}
        sort={(filter.sort as ClosedSort) || "closed"}
        skip={Number(filter.skip) || 0}
        quarters={d.quarterly}
        tabDrill={{ all: closedDrill, won: wonDrill, lost: lostDrill }}
        onTab={(t) => patch({ tab: t === "all" ? "" : t, skip: "" })}
        onSort={(s) => patch({ sort: s === "closed" ? "" : s, skip: "" })}
        onPage={(skip) => patch({ skip: skip ? String(skip) : "" })}
        onReset={reset}
      />

      <p className="col-span-full text-xs text-ink-muted">
        {d.target_note} Without a target for the exact filters, the target rolls up from the reporting branches, salespeople or regions
        underneath. Bookings are shown as L0 (Closed Won) and L0-X ({l0xHint.replace(/\.$/, "")}); attainment uses L0 + L0-X. Expected by
        today = each quarter&apos;s target × the share of that quarter elapsed. Win rate = won ÷ (won + lost); by value
        uses Closed Won and Closed Lost value.
      </p>
    </div>
  );
}
