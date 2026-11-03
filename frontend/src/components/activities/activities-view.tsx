"use client";

import { FilterToolbar, SearchFilter, SelectFilter } from "@/components/forms/filter-toolbar";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { PageShell } from "@/components/shared/page-shell";
import { Input } from "@/components/ui/input";
import { useUrlFilter } from "@/hooks/use-url-filter";
import { lookupsOf, useConfig } from "@/lib/api/config";
import { ActivityTimeline } from "./activity-timeline";

/** Activity List: every interaction the caller can see, filterable server-side. */
export function ActivitiesView() {
  const cfg = useConfig().data;
  const { filter, setFilter, patch } = useUrlFilter();
  return (
    <PageShell
      crumbs={[{ label: "Sales" }, { label: "Activities" }]}
      title="Sales Activities"
      subtitle="Customer visits, calls, meetings, emails and events, on Accounts and Sales Initiatives."
    >
      <FilterToolbar active={Object.values(filter).some(Boolean)} onReset={() => setFilter({})}>
        <SearchFilter aria-label="Search" placeholder="Search subject or number…" value={filter.search ?? ""} onChange={(e) => patch({ search: e.target.value })} />
        <SelectFilter aria-label="Type" value={filter.type_id ?? ""} onChange={(e) => patch({ type_id: e.target.value })}>
          <option value="">Type [All]</option>
          {lookupsOf(cfg, "ACTIVITY_TYPE", true).map((l) => (
            <option key={l.id} value={l.id}>{l.label}</option>
          ))}
        </SelectFilter>
        <SelectFilter aria-label="Purpose" value={filter.purpose_id ?? ""} onChange={(e) => patch({ purpose_id: e.target.value })}>
          <option value="">Purpose [All]</option>
          {lookupsOf(cfg, "ACTIVITY_PURPOSE", true).map((l) => (
            <option key={l.id} value={l.id}>{l.label}</option>
          ))}
        </SelectFilter>
        <SelectFilter aria-label="Context" value={filter.context_type ?? ""} onChange={(e) => patch({ context_type: e.target.value })}>
          <option value="">Context [All]</option>
          <option value="account">Account-level only</option>
          <option value="initiative">Sales Initiative only</option>
        </SelectFilter>
        <div className="w-52">
          <ResourcePicker className="h-9 text-sm" value={filter.owner_id || null} onChange={(id) => patch({ owner_id: id ?? "" })} placeholder="Owner [All]" activeOnly={false} />
        </div>
        <Input aria-label="From" title="From" type="date" className="h-9 w-40 text-sm" value={filter.date_from ?? ""} onChange={(e) => patch({ date_from: e.target.value })} />
        <Input aria-label="To" title="To" type="date" className="h-9 w-40 text-sm" value={filter.date_to ?? ""} onChange={(e) => patch({ date_to: e.target.value })} />
      </FilterToolbar>
      <ActivityTimeline filter={filter} />
    </PageShell>
  );
}
