"use client";

import { FilterToolbar, SelectFilter } from "@/components/forms/filter-toolbar";
import { ResourcePicker } from "@/components/forms/resource-picker";
import type { UrlFilter } from "@/hooks/use-url-filter";
import { currentFy, useConfig } from "@/lib/api/config";
import { activeClassifications, useSalesStructure } from "@/lib/api/sales-structure";

const SELLERS = ["SALESPERSON", "SALES_MANAGER", "SALES_HEAD"] as const;

/** The common filters of both dashboards and every report: period (FY + quarter),
 *  salesperson, sales team, geography, region and one value per classification. */
export function DashFilterBar({
  filter,
  onChange,
  showPeriod = true,
  showReset = true,
}: {
  filter: UrlFilter;
  onChange: (next: UrlFilter) => void;
  showPeriod?: boolean;
  // Off when the host screen has its own Reset covering these filters.
  showReset?: boolean;
}) {
  const cfg = useConfig().data;
  const structure = useSalesStructure().data;
  const fyId = filter.fy_id || currentFy(cfg)?.id || "";
  const chosen = Object.fromEntries((filter.cls ?? "").split(",").filter(Boolean).map((p) => p.split(":") as [string, string]));
  const setCls = (clsId: string, valueId: string) => {
    const next = { ...chosen, [clsId]: valueId };
    if (!valueId) delete next[clsId];
    onChange({ ...filter, cls: Object.entries(next).map(([k, v]) => `${k}:${v}`).join(",") });
  };
  const set = (patch: UrlFilter) => onChange({ ...filter, ...patch });
  const regions = (structure?.regions ?? []).filter((r) => !filter.geography_id || r.geography_id === filter.geography_id);
  const active = Object.entries(filter).some(([k, v]) => v && !["view", "tab"].includes(k));

  return (
    <FilterToolbar className="mb-5" active={showReset && active} onReset={() => onChange({})}>
      {showPeriod ? (
        <>
          <SelectFilter width="sm" aria-label="Financial year" value={fyId} onChange={(e) => set({ fy_id: e.target.value })}>
            {(cfg?.financial_years ?? []).map((fy) => (
              <option key={fy.id} value={fy.id}>
                {fy.label}
              </option>
            ))}
          </SelectFilter>
          <SelectFilter width="sm" aria-label="Quarter" value={filter.quarter ?? ""} onChange={(e) => set({ quarter: e.target.value })}>
            <option value="">Quarter [All]</option>
            {[1, 2, 3, 4].map((q) => (
              <option key={q} value={q}>
                Q{q}
              </option>
            ))}
          </SelectFilter>
        </>
      ) : null}
      <div className="w-52">
        <ResourcePicker className="h-9 text-sm" value={filter.owner_id || null} onChange={(id) => set({ owner_id: id ?? "" })} roleCodes={SELLERS} placeholder="Salesperson [All]" activeOnly={false} />
      </div>
      <SelectFilter aria-label="Sales team" value={filter.sales_team_id ?? ""} onChange={(e) => set({ sales_team_id: e.target.value })}>
        <option value="">Sales team [All]</option>
        {(structure?.teams ?? []).map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
      </SelectFilter>
      <SelectFilter aria-label="Geography" value={filter.geography_id ?? ""} onChange={(e) => set({ geography_id: e.target.value, region_id: "" })}>
        <option value="">Geography [All]</option>
        {(structure?.geographies ?? []).map((g) => (
          <option key={g.id} value={g.id}>
            {g.name}
          </option>
        ))}
      </SelectFilter>
      <SelectFilter aria-label="Region" value={filter.region_id ?? ""} onChange={(e) => set({ region_id: e.target.value })}>
        <option value="">Region [All]</option>
        {regions.map((r) => (
          <option key={r.id} value={r.id}>
            {r.name}
          </option>
        ))}
      </SelectFilter>
      {activeClassifications(structure).map((c) => (
        <SelectFilter key={c.id} aria-label={c.name} value={chosen[c.id] ?? ""} onChange={(e) => setCls(c.id, e.target.value)}>
          <option value="">{c.name} [All]</option>
          {c.values.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </SelectFilter>
      ))}
    </FilterToolbar>
  );
}
