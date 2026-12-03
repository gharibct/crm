"use client";

import { FilterToolbar, MoreFilterField, SearchFilter, SelectFilter, alwaysShownChip, type FilterChip } from "@/components/forms/filter-toolbar";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { NativeSelect } from "@/components/ui/native-select";
import { FILTER_ALL, withoutAll, type UrlFilter } from "@/hooks/use-url-filter";
import { ACCOUNT_STATUSES, LIFECYCLE_STATUSES } from "@/lib/api/accounts";
import { useSalesStructure } from "@/lib/api/sales-structure";
import { useUsersByIds } from "@/lib/api/users";

// Extended filter toolbar (redesign 2026-11): search, Lifecycle, Account status and Engagement always on
// the row; Owner, Geography and Region behind "More filters". The list opens on Lifecycle All / Status All /
// Engagement Active (ACCOUNT_LIST_DEFAULTS). Those three keys use "all" for their "[All]" choice, because an empty
// value falls back to the default, and are always shown under "Showing:" (user decision 2026-11-24), "All"
// included. Strategic belongs to the group cards and shows as a chip only.

const ALL = FILTER_ALL;

/** Conditions the Accounts list opens with; Reset returns to them. */
export const ACCOUNT_LIST_DEFAULTS: UrlFilter = { lifecycle_status: ALL, account_status: ALL, engagement_status: "Active" };

/** The URL filter as the API takes it: "all" on a defaulted key means no condition. */
export function accountQuery(f: UrlFilter): UrlFilter {
  return withoutAll(f, Object.keys(ACCOUNT_LIST_DEFAULTS));
}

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

  // Always shown, "All" included, so the user sees what the list is limited to. An "All" chip has no remove.
  const always = (key: string, label: string): FilterChip => alwaysShownChip(filter, key, label, onChange);
  const optional: [key: string, label: string | null][] = [
    ["search", filter.search ? `Search: ${filter.search}` : null],
    ["geography_id", filter.geography_id ? `Geography: ${nameOf(geographies, filter.geography_id)}` : null],
    ["region_id", filter.region_id ? `Region: ${nameOf(structure?.regions ?? [], filter.region_id)}` : null],
    ["is_strategic", filter.is_strategic ? "Strategic" : null],
    ["owner_id", filter.owner_id ? `Owner: ${owners.data?.find((u) => u.id === filter.owner_id)?.full_name ?? "…"}` : null],
  ];
  const extra = optional.filter(([, label]) => label);
  const chips: FilterChip[] = [
    always("lifecycle_status", "Lifecycle"),
    always("account_status", "Status"),
    always("engagement_status", "Engagement"),
    ...extra.map(([key, label]) => ({
      key,
      label: label as string,
      onRemove: () => onChange(key === "geography_id" ? { geography_id: "", region_id: "" } : { [key]: "" }),
    })),
  ];
  const moreCount = [filter.owner_id, filter.geography_id, filter.region_id].filter(Boolean).length;

  return (
    <FilterToolbar
      active={extra.length > 0 || Object.keys(ACCOUNT_LIST_DEFAULTS).some((k) => (filter[k] || ALL) !== ACCOUNT_LIST_DEFAULTS[k])}
      onReset={onReset}
      chips={chips}
      moreCount={moreCount}
      defaultMoreOpen={moreCount > 0}
      more={
        <>
          <MoreFilterField label="Owner">
            <ResourcePicker className="h-10 text-sm" value={filter.owner_id || null} onChange={(id) => onChange({ owner_id: id ?? "" })} placeholder="Owner [All]" />
          </MoreFilterField>
          <MoreFilterField label="Geography" htmlFor="acc-geography">
            <NativeSelect id="acc-geography" className="h-10 text-sm" value={filter.geography_id ?? ""} onChange={(e) => onChange({ geography_id: e.target.value, region_id: "" })}>
              <option value="">Geography [All]</option>
              {geographies.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </NativeSelect>
          </MoreFilterField>
          <MoreFilterField label="Region" htmlFor="acc-region">
            <NativeSelect id="acc-region" className="h-10 text-sm" value={filter.region_id ?? ""} onChange={(e) => onChange({ region_id: e.target.value })}>
              <option value="">Region [All]</option>
              {regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </NativeSelect>
          </MoreFilterField>
        </>
      }
    >
      <SearchFilter aria-label="Search accounts" placeholder="Name, code or HQ" value={filter.search ?? ""} onChange={(e) => onChange({ search: e.target.value })} />
      <SelectFilter aria-label="Lifecycle" value={filter.lifecycle_status || ALL} onChange={(e) => onChange({ lifecycle_status: e.target.value })}>
        <option value={ALL}>Lifecycle [All]</option>
        {LIFECYCLE_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
      </SelectFilter>
      <SelectFilter aria-label="Account status" value={filter.account_status || ALL} onChange={(e) => onChange({ account_status: e.target.value })}>
        <option value={ALL}>Account Status [All]</option>
        {ACCOUNT_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
      </SelectFilter>
      <SelectFilter aria-label="Engagement" value={filter.engagement_status || ALL} onChange={(e) => onChange({ engagement_status: e.target.value })}>
        <option value={ALL}>Engagement [All]</option>
        <option value="Active">Active</option>
        <option value="Dormant">Dormant</option>
      </SelectFilter>
    </FilterToolbar>
  );
}
