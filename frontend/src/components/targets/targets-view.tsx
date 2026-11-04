"use client";

import * as React from "react";

import { EmptyState } from "@/components/forms/empty-state";
import { SearchFilter, SelectFilter } from "@/components/forms/filter-toolbar";
import { PaginationBar } from "@/components/forms/pagination-bar";
import { LoadingState, PageShell, Tabs } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { useFitPageSize } from "@/hooks/use-fit-page-size";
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


/** Sales Targets & Allocation: one tab per independent dimension (Geography, Region, Salesperson and each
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
  const PAGE_SIZE = useFitPageSize(48, { min: 8 });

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

  return (
    <PageShell
      crumbs={[{ label: "Plan & report" }, { label: "Sales Targets" }]}
      title="Sales Targets & Allocation"
      subtitle="Quarterly booking targets per dimension, compared with Closed Won bookings (USD). Each dimension is planned independently; targets are never combined or added across dimensions."
    >
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <SelectFilter
          width="sm"
          aria-label="Financial year"
          value={fyId}
          onChange={(e) => patch({ fy_id: e.target.value, skip: "" })}
        >
          {(cfg?.financial_years ?? []).map((f) => (
            <option key={f.id} value={f.id}>
              {f.label}
            </option>
          ))}
        </SelectFilter>
        <SearchFilter
          placeholder={`Search ${valueHeader.toLowerCase()}…`}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Search"
        />
      </div>

      <Tabs
        tabs={tabs}
        active={tab}
        onChange={(id) => {
          setSearch("");
          patch({ tab: id === "geography" ? "" : id, q: "", skip: "" });
        }}
      />

      {!fyId ? (
        <EmptyState>
          Configure a financial year first (Administration).
        </EmptyState>
      ) : plan.isLoading ? (
        <LoadingState />
      ) : plan.isError ? (
        <QueryErrorState error={plan.error} onRetry={() => plan.refetch()} />
      ) : !rows.length ? (
        <EmptyState>
          {filter.q
            ? `No ${valueHeader.toLowerCase()} matches "${filter.q}".`
            : `No active ${valueHeader.toLowerCase()} values to plan.`}
        </EmptyState>
      ) : (
        <>
          {!rows.some((r) => r.can_edit) ? (
            <p className="mb-3 text-xs text-ink-muted">
              You can read these targets; your role cannot plan{" "}
              {valueHeader.toLowerCase()} targets.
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
          <PaginationBar
            skip={plan.data!.skip}
            limit={plan.data!.limit}
            total={plan.data!.total}
            onPageChange={(s) => patch({ skip: String(s) })}
          />
        </>
      )}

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
    </PageShell>
  );
}
