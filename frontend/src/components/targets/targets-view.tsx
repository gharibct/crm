"use client";

import * as React from "react";

import { ExportButton } from "@/components/forms/export-button";
import { FilterToolbar, SearchFilter, SelectFilter } from "@/components/forms/filter-toolbar";
import { Empty, Pager, PillTabs } from "@/components/shared/glass-kit";
import { LoadingState } from "@/components/shared/page-shell";
import { DashboardHeader } from "@/components/shared/page-header";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { useUrlFilter } from "@/hooks/use-url-filter";
import { currentFy, fyQuarters, useConfig } from "@/lib/api/config";
import {
  activeClassifications,
  useSalesStructure,
} from "@/lib/api/sales-structure";
import {
  DIMENSION_LABELS,
  fetchAllPlanRows,
  TARGET_TYPE_LABELS,
  useTargetPlan,
  type PlanRow,
  type TargetDimension,
  type TargetType,
} from "@/lib/api/targets";
import type { ExportColumn } from "@/lib/export";
import { TargetPlanGrid } from "./target-plan-grid";
import { TargetRowDrawer } from "./target-row-drawer";


function exportColumns(valueHeader: string): ExportColumn<PlanRow>[] {
  return [
    { header: valueHeader, value: (r) => r.label },
    { header: "Detail", value: (r) => r.sub },
    { header: "Active", value: (r) => (r.is_active ? "Yes" : "No") },
    ...[0, 1, 2, 3].flatMap((i): ExportColumn<PlanRow>[] => [
      { header: `Q${i + 1} target (USD)`, value: (r) => r.quarters[i]?.target_usd, money: true },
      { header: `Q${i + 1} L0 (USD)`, value: (r) => (r.quarters[i] ? r.quarters[i].achievement_usd - r.quarters[i].achievement_l0x_usd : null), money: true },
      { header: `Q${i + 1} L0-X (USD)`, value: (r) => r.quarters[i]?.achievement_l0x_usd, money: true },
      { header: `Q${i + 1} won (USD)`, value: (r) => r.quarters[i]?.achievement_usd, money: true },
    ]),
    { header: "Annual target (USD)", value: (r) => r.annual_target_usd, money: true },
    { header: "L0 (USD)", value: (r) => r.annual_achievement_usd - r.annual_achievement_l0x_usd, money: true },
    { header: "L0-X (USD)", value: (r) => r.annual_achievement_l0x_usd, money: true },
    { header: "Achieved (USD)", value: (r) => r.annual_achievement_usd, money: true },
    { header: "Achieved %", value: (r) => r.achievement_pct },
  ];
}

/** Sales Targets & Allocation (UX blue-glass redesign, targets.html): one tab per independent dimension (Geography, Region, Salesperson and each
 *  classification), each a read-only Q1–Q4 grid of that dimension's values; Edit opens the row drawer.
 *  A Sales | Revenue switch above the tabs (decision 2026-12-11) picks the target type: the grid, drawer, export and
 *  "won" links show that type and its measure. `type`, `fy_id`, `tab`, `q` and `skip` live in the URL. Revenue is the
 *  default: every target planned before 2026-12-11 is a Revenue target. */
export function TargetsView() {
  const cfg = useConfig().data;
  const structure = useSalesStructure().data;
  const { filter, patch } = useUrlFilter();
  const classifications = activeClassifications(structure);
  const targetType: TargetType = filter.type === "sales" ? "sales" : "revenue";
  const typeLabel = TARGET_TYPE_LABELS[targetType];

  const tabs = [
    ...(["geography", "region", "salesperson"] as const).map((d) => ({
      id: d as string,
      label: DIMENSION_LABELS[d],
    })),
    ...classifications.map((c) => ({ id: `cls:${c.id}`, label: c.name })),
  ];
  const tab = tabs.some((t) => t.id === filter.tab) ? filter.tab : "geography";
  const dimension: TargetDimension = tab.startsWith("cls:")
    ? "classification"
    : (tab as TargetDimension);
  const classificationId = tab.startsWith("cls:") ? tab.slice(4) : undefined;
  const valueHeader = tabs.find((t) => t.id === tab)?.label ?? "Value";
  const fy =
    cfg?.financial_years.find((f) => f.id === filter.fy_id) ?? currentFy(cfg);
  const fyId = fy?.id ?? "";
  const quarters = fy ? fyQuarters(fy) : [];
  const skip = Number(filter.skip) || 0;
  const PAGE_SIZE = 10;

  const [search, setSearch] = React.useState(filter.q ?? "");
  const [open, setOpen] = React.useState<{
    row: PlanRow;
    edit: boolean;
  } | null>(null);
  const plan = useTargetPlan({
    target_type: targetType,
    fy_id: fyId,
    dimension,
    classification_id: classificationId,
    search: filter.q,
    skip,
    limit: PAGE_SIZE,
  });
  const rows = plan.data?.items ?? [];

  React.useEffect(() => {
    const id = setTimeout(() => {
      if ((filter.q ?? "") !== search) patch({ q: search, skip: "" });
    }, 300);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- debounce on the typed term only
  }, [search]);

  const filtered = Boolean(filter.q);
  return (
    <main className="min-w-0 flex-1 px-4 pb-10 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-[1400px]">
        <DashboardHeader
          eyebrow="Sales targets"
          title="Sales targets & allocation"
          meta={
            targetType === "sales"
              ? "Monthly Sales targets, shown by quarter, vs closed won deal values at their actual close dates (USD). Each dimension is planned on its own; targets are never added across dimensions."
              : "Monthly Revenue targets, shown by quarter, vs won revenue at its revenue dates (USD). Each dimension is planned on its own; targets are never added across dimensions."
          }
          actions={
            <ExportButton
              title={`${typeLabel} targets ${fy?.label ?? ""} by ${valueHeader}`}
              columns={exportColumns(valueHeader)}
              rows={() => fetchAllPlanRows({ target_type: targetType, fy_id: fyId, dimension, classification_id: classificationId, search: filter.q })}
              disabled={!plan.data?.total}
            />
          }
        />

        <FilterToolbar
          active={filtered}
          onReset={() => {
            setSearch("");
            patch({ q: "", skip: "" });
          }}
        >
          <SelectFilter width="lg" aria-label="Fiscal year" value={fyId} onChange={(e) => patch({ fy_id: e.target.value, skip: "" })}>
            {(cfg?.financial_years ?? []).map((f) => (
              <option key={f.id} value={f.id}>
                Fiscal year: {f.label}
              </option>
            ))}
          </SelectFilter>
          <SearchFilter placeholder={`Search ${valueHeader.toLowerCase()}`} value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search" />
        </FilterToolbar>

        <section
          aria-label={`Targets by ${valueHeader.toLowerCase()}`}
          className="rounded-card border border-glass-line bg-glass-card pt-5 pb-4 shadow-card backdrop-blur-[var(--blur-card)] sm:pt-6"
        >
          <div className="mb-3 px-5 sm:px-6">
            <PillTabs<TargetType>
              label="Target type"
              value={targetType}
              onChange={(t) => {
                setOpen(null);
                patch({ type: t === "revenue" ? "" : t, skip: "" });
              }}
              tabs={[
                { key: "sales", label: "Sales targets" },
                { key: "revenue", label: "Revenue targets" },
              ]}
            />
          </div>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 px-5 sm:px-6">
            <PillTabs
              label="Dimension"
              value={tab}
              onChange={(id) => {
                setSearch("");
                patch({ tab: id === "geography" ? "" : id, q: "", skip: "" });
              }}
              tabs={tabs.map((t) => ({ key: t.id, label: t.label }))}
            />
            <ExportButton
              size="sm"
              title={`${typeLabel} targets ${fy?.label ?? ""} by ${valueHeader}`}
              columns={exportColumns(valueHeader)}
              rows={() => fetchAllPlanRows({ target_type: targetType, fy_id: fyId, dimension, classification_id: classificationId, search: filter.q })}
              disabled={!plan.data?.total}
            />
          </div>
          {!fyId ? (
            <Empty title="No financial year">Configure a financial year first (Administration).</Empty>
          ) : plan.isLoading ? (
            <LoadingState />
          ) : plan.isError ? (
            <div className="px-5 sm:px-6">
              <QueryErrorState error={plan.error} onRetry={() => plan.refetch()} />
            </div>
          ) : !rows.length ? (
            <Empty title={`No ${valueHeader.toLowerCase()} match`}>
              {filter.q ? "Try another search." : `No active ${valueHeader.toLowerCase()} values to plan.`}
            </Empty>
          ) : (
            <>
              {!rows.some((r) => r.can_edit) ? (
                <p className="mb-3 px-5 text-xs text-ink-muted sm:px-6">
                  You can read these targets; your role cannot plan {valueHeader.toLowerCase()} targets.
                </p>
              ) : null}
              <TargetPlanGrid
                targetType={targetType}
                rows={rows}
                quarters={quarters}
                fyId={fyId}
                dimension={dimension}
                classificationId={classificationId}
                valueHeader={valueHeader}
                onOpen={(row, edit) => setOpen({ row, edit })}
              />
              <Pager skip={plan.data!.skip} limit={plan.data!.limit} total={plan.data!.total} onPage={(s) => patch({ skip: String(s) })} />
            </>
          )}
        </section>
      </div>

      <TargetRowDrawer
        targetType={targetType}
        row={open?.row ?? null}
        editing={!!open?.edit}
        quarters={quarters}
        fyId={fyId}
        fyLabel={fy?.label ?? ""}
        dimension={dimension}
        classificationId={classificationId}
        dimensionLabel={valueHeader}
        onEdit={() => setOpen((o) => (o ? { ...o, edit: true } : o))}
        onClose={() => setOpen(null)}
      />
    </main>
  );
}
