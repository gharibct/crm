"use client";

import * as React from "react";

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
  useTargetPlan,
  type PlanRow,
  type TargetDimension,
} from "@/lib/api/targets";
import { TargetPlanGrid } from "./target-plan-grid";
import { TargetRowDrawer } from "./target-row-drawer";


/** Sales Targets & Allocation (UX blue-glass redesign, targets.html): one tab per independent dimension (Geography, Region, Salesperson and each
 *  classification), each a read-only Q1–Q4 grid of that dimension's values; Edit opens the row drawer.
 *  `fy_id`, `tab`, `q` and `skip` live in the URL. */
export function TargetsView() {
  const cfg = useConfig().data;
  const structure = useSalesStructure().data;
  const { filter, patch } = useUrlFilter();
  const classifications = activeClassifications(structure);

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
          meta="Monthly booking targets, shown by quarter, vs closed won (USD). Each dimension is planned on its own; targets are never added across dimensions."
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
          <PillTabs
            label="Dimension"
            className="mb-4 px-5 sm:px-6"
            value={tab}
            onChange={(id) => {
              setSearch("");
              patch({ tab: id === "geography" ? "" : id, q: "", skip: "" });
            }}
            tabs={tabs.map((t) => ({ key: t.id, label: t.label }))}
          />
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
