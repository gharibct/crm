"use client";

import * as React from "react";

import { FilterToolbar, MoreFilterField, pillFilterClass, SelectFilter, type FilterChip } from "@/components/forms/filter-toolbar";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { NativeSelect } from "@/components/ui/native-select";
import type { UrlFilter } from "@/hooks/use-url-filter";
import { currentFy, useConfig } from "@/lib/api/config";
import { activeClassifications, classificationValueName, useSalesStructure } from "@/lib/api/sales-structure";
import { useUsersByIds } from "@/lib/api/users";


/** The common filters of every report: period (FY + quarter), salesperson and reporting manager on the line;
 *  geography, region and one value per classification under "More filters"; every active filter as a
 *  removable chip (like the Opportunities list). `leading` / `extra` / `extraChips` let the report
 *  add its own search and filters to the same toolbar. */
export function DashFilterBar({
  filter,
  onChange,
  showPeriod = true,
  showReset = true,
  showMore = true,
  showManager = true,
  leading,
  extra,
  extraChips = [],
}: {
  filter: UrlFilter;
  onChange: (next: UrlFilter) => void;
  showPeriod?: boolean;
  // Off when the host screen has its own Reset covering these filters.
  showReset?: boolean;
  // Off when the report has no use for geography / region / classification filters.
  showMore?: boolean;
  // Off when the report has no use for the reporting-manager filter.
  showManager?: boolean;
  leading?: React.ReactNode;
  extra?: React.ReactNode;
  extraChips?: FilterChip[];
}) {
  const cfg = useConfig().data;
  const structure = useSalesStructure().data;
  const owners = useUsersByIds([filter.owner_id, filter.manager_id]);
  const fyId = filter.fy_id || currentFy(cfg)?.id || "";
  const classes = activeClassifications(structure);
  const chosen = Object.fromEntries((filter.cls ?? "").split(",").filter(Boolean).map((p) => p.split(":") as [string, string]));
  const setCls = (clsId: string, valueId: string) => {
    const next = { ...chosen, [clsId]: valueId };
    if (!valueId) delete next[clsId];
    onChange({ ...filter, cls: Object.entries(next).map(([k, v]) => `${k}:${v}`).join(",") });
  };
  const set = (patch: UrlFilter) => onChange({ ...filter, ...patch });
  const regions = (structure?.regions ?? []).filter((r) => !filter.geography_id || r.geography_id === filter.geography_id);
  const nameOf = <T extends { id: string; name: string }>(list: T[] | undefined, id: string) => list?.find((x) => x.id === id)?.name ?? "selected";

  // The financial year always has a value, so it is never a chip; everything else is removable.
  const chips: FilterChip[] = [
    filter.quarter && { key: "quarter", label: `Quarter: Q${filter.quarter}`, onRemove: () => set({ quarter: "" }) },
    filter.owner_id && { key: "owner_id", label: `Salesperson: ${owners.data?.find((u) => u.id === filter.owner_id)?.full_name ?? "selected"}`, onRemove: () => set({ owner_id: "" }) },
    filter.manager_id && { key: "manager_id", label: `Reporting to: ${owners.data?.find((u) => u.id === filter.manager_id)?.full_name ?? "selected"}`, onRemove: () => set({ manager_id: "" }) },
    filter.geography_id && { key: "geography_id", label: `Geography: ${nameOf(structure?.geographies, filter.geography_id)}`, onRemove: () => set({ geography_id: "", region_id: "" }) },
    filter.region_id && { key: "region_id", label: `Region: ${nameOf(structure?.regions, filter.region_id)}`, onRemove: () => set({ region_id: "" }) },
    ...Object.entries(chosen).map(([clsId, valueId]) => ({
      key: `cls:${clsId}`,
      label: `${classes.find((c) => c.id === clsId)?.name ?? "Classification"}: ${classificationValueName(structure, valueId)}`,
      onRemove: () => setCls(clsId, ""),
    })),
    ...extraChips,
  ].filter(Boolean) as FilterChip[];

  return (
    <FilterToolbar
      className="mb-3"
      active={showReset && chips.length > 0}
      onReset={() => onChange({})}
      chips={chips}
      moreCount={showMore ? [filter.geography_id, filter.region_id].filter(Boolean).length + Object.keys(chosen).length : 0}
      more={
        showMore ? (
        <>
          <MoreFilterField label="Geography" htmlFor="f-geo">
            <NativeSelect id="f-geo" className="h-10 text-sm" value={filter.geography_id ?? ""} onChange={(e) => set({ geography_id: e.target.value, region_id: "" })}>
              <option value="">Geography [All]</option>
              {(structure?.geographies ?? []).map((g) => (
                <option key={g.id} value={g.id}>{g.name}</option>
              ))}
            </NativeSelect>
          </MoreFilterField>
          <MoreFilterField label="Region" htmlFor="f-region">
            <NativeSelect id="f-region" className="h-10 text-sm" value={filter.region_id ?? ""} onChange={(e) => set({ region_id: e.target.value })}>
              <option value="">Region [All]</option>
              {regions.map((r) => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </NativeSelect>
          </MoreFilterField>
          {classes.map((c) => (
            <MoreFilterField key={c.id} label={c.name} htmlFor={`f-cls-${c.id}`}>
              <NativeSelect id={`f-cls-${c.id}`} className="h-10 text-sm" value={chosen[c.id] ?? ""} onChange={(e) => setCls(c.id, e.target.value)}>
                <option value="">{c.name} [All]</option>
                {c.values.map((v) => (
                  <option key={v.id} value={v.id}>{v.name}</option>
                ))}
              </NativeSelect>
            </MoreFilterField>
          ))}
        </>
        ) : undefined
      }
    >
      {leading}
      {showPeriod ? (
        <>
          <SelectFilter width="sm" aria-label="Financial year" value={fyId} onChange={(e) => set({ fy_id: e.target.value })}>
            {(cfg?.financial_years ?? []).map((fy) => (
              <option key={fy.id} value={fy.id}>{fy.label}</option>
            ))}
          </SelectFilter>
          <SelectFilter width="sm" aria-label="Quarter" value={filter.quarter ?? ""} onChange={(e) => set({ quarter: e.target.value })}>
            <option value="">Quarter [All]</option>
            {[1, 2, 3, 4].map((q) => (
              <option key={q} value={q}>Q{q}</option>
            ))}
          </SelectFilter>
        </>
      ) : null}
      <div className="w-52">
        <ResourcePicker className={pillFilterClass(!!filter.owner_id)} value={filter.owner_id || null} onChange={(id) => set({ owner_id: id ?? "" })} permission="opportunity.create" placeholder="Salesperson [All]" />
      </div>
      {showManager ? (
        <div className="w-52">
          <ResourcePicker className={pillFilterClass(!!filter.manager_id)} value={filter.manager_id || null} onChange={(id) => set({ manager_id: id ?? "" })} userType="SALES" placeholder="Reporting manager [All]" />
        </div>
      ) : null}
      {extra}
    </FilterToolbar>
  );
}
