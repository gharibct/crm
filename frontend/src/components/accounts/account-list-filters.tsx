"use client";

import { FilterToolbar, MoreFilterField, SearchFilter, SelectFilter, type FilterChip } from "@/components/forms/filter-toolbar";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { NativeSelect } from "@/components/ui/native-select";
import type { UrlFilter } from "@/hooks/use-url-filter";
import { ACCOUNT_STATUSES, LIFECYCLE_STATUSES } from "@/lib/api/accounts";
import { useSalesStructure } from "@/lib/api/sales-structure";
import { useUsersByIds } from "@/lib/api/users";

// Extended filter toolbar (redesign 2026-11): search, Owner and Geography on the row; the rest
// behind "More filters". The group cards own lifecycle / strategic / attention, so only
// Lifecycle (for Lead and Opportunity, which have no card) appears here, and Strategic and
// Need attention show as chips only.

export function AccountListFilters({
  filter,
  onChange,
  onReset,
}: {
  filter: UrlFilter;
  onChange: (patch: UrlFilter) => void;
  onReset: () => void;
}) {
  const structure = useSalesStructure().data;
  const owners = useUsersByIds([filter.owner_id]);
  const geographies = structure?.geographies ?? [];
  const regions = (structure?.regions ?? []).filter((r) => !filter.geography_id || r.geography_id === filter.geography_id);
  const nameOf = (list: { id: string; name: string }[], id: string) => list.find((x) => x.id === id)?.name ?? "…";

  const chipDefs: [key: string, label: string | null][] = [
    ["search", filter.search ? `Search: ${filter.search}` : null],
    ["geography_id", filter.geography_id ? `Geography: ${nameOf(geographies, filter.geography_id)}` : null],
    ["region_id", filter.region_id ? `Region: ${nameOf(structure?.regions ?? [], filter.region_id)}` : null],
    ["account_status", filter.account_status ? `Status: ${filter.account_status}` : null],
    ["lifecycle_status", filter.lifecycle_status ? `Lifecycle: ${filter.lifecycle_status}` : null],
    ["engagement_status", filter.engagement_status ? `Engagement: ${filter.engagement_status}` : null],
    ["is_strategic", filter.is_strategic ? "Strategic" : null],
    ["attention", filter.attention ? "Need attention" : null],
    ["owner_id", filter.owner_id ? `Owner: ${owners.data?.find((u) => u.id === filter.owner_id)?.full_name ?? "…"}` : null],
  ];
  const chips: FilterChip[] = chipDefs
    .filter(([, label]) => label)
    .map(([key, label]) => ({
      key,
      label: label as string,
      onRemove: () => onChange(key === "geography_id" ? { geography_id: "", region_id: "" } : { [key]: "" }),
    }));
  const moreCount = [filter.account_status, filter.lifecycle_status, filter.engagement_status, filter.region_id].filter(Boolean).length;

  return (
    <FilterToolbar
      active={chips.length > 0}
      onReset={onReset}
      chips={chips}
      moreCount={moreCount}
      defaultMoreOpen={moreCount > 0}
      more={
        <>
          <MoreFilterField label="Account status" htmlFor="acc-status">
            <NativeSelect id="acc-status" className="h-9 text-sm" value={filter.account_status ?? ""} onChange={(e) => onChange({ account_status: e.target.value })}>
              <option value="">Account Status [All]</option>
              {ACCOUNT_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
            </NativeSelect>
          </MoreFilterField>
          <MoreFilterField label="Lifecycle" htmlFor="acc-lifecycle">
            <NativeSelect id="acc-lifecycle" className="h-9 text-sm" value={filter.lifecycle_status ?? ""} onChange={(e) => onChange({ lifecycle_status: e.target.value })}>
              <option value="">Lifecycle [All]</option>
              {LIFECYCLE_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
            </NativeSelect>
          </MoreFilterField>
          <MoreFilterField label="Engagement" htmlFor="acc-engagement">
            <NativeSelect id="acc-engagement" className="h-9 text-sm" value={filter.engagement_status ?? ""} onChange={(e) => onChange({ engagement_status: e.target.value })}>
              <option value="">Engagement [All]</option>
              <option value="Active">Active</option>
              <option value="Dormant">Dormant</option>
            </NativeSelect>
          </MoreFilterField>
          <MoreFilterField label="Region" htmlFor="acc-region">
            <NativeSelect id="acc-region" className="h-9 text-sm" value={filter.region_id ?? ""} onChange={(e) => onChange({ region_id: e.target.value })}>
              <option value="">Region [All]</option>
              {regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </NativeSelect>
          </MoreFilterField>
        </>
      }
    >
      <SearchFilter aria-label="Search accounts" placeholder="Name, code or HQ…" value={filter.search ?? ""} onChange={(e) => onChange({ search: e.target.value })} />
      <div className="w-52">
        <ResourcePicker className="h-9 text-sm" value={filter.owner_id || null} onChange={(id) => onChange({ owner_id: id ?? "" })} placeholder="Owner [All]" activeOnly={false} />
      </div>
      <SelectFilter aria-label="Geography" value={filter.geography_id ?? ""} onChange={(e) => onChange({ geography_id: e.target.value, region_id: "" })}>
        <option value="">Geography [All]</option>
        {geographies.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
      </SelectFilter>
    </FilterToolbar>
  );
}
