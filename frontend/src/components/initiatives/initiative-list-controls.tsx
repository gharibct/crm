"use client";

import * as React from "react";

import { FilterToolbar, MoreFilterField, SearchFilter, SelectFilter } from "@/components/forms/filter-toolbar";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { NativeSelect } from "@/components/ui/native-select";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import type { UrlFilter } from "@/hooks/use-url-filter";
import { FUNNEL_CODES, lookupsOf, periodOptions, useConfig } from "@/lib/api/config";
import { STATES, type InitiativeListSummary, type LifecycleCard } from "@/lib/api/initiatives";
import { activeClassifications, selectableValues, useSalesStructure } from "@/lib/api/sales-structure";
import { useUsersByIds } from "@/lib/api/users";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { LIFECYCLE, filterChips, withoutChip } from "./initiative-list-model";

const SELLERS = ["SALESPERSON", "SALES_MANAGER", "SALES_HEAD"] as const;

/** Lifecycle summary cards: counts and USD value from the server; choosing one sets the
 *  state / Main Status filters. They replace the old quick-filter chips. */
export function LifecycleCards({
  summary,
  active,
  onPick,
}: {
  summary: { data?: InitiativeListSummary; isError: boolean; error: unknown; refetch: () => void };
  active: LifecycleCard | null;
  onPick: (card: (typeof LIFECYCLE)[number]) => void;
}) {
  if (summary.isError) return <QueryErrorState error={summary.error as Error} onRetry={summary.refetch} />;
  return (
    <div role="group" aria-label="Lifecycle" className="mb-4 grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-2.5">
      {LIFECYCLE.map((c) => {
        const on = active === c.key;
        const fig = summary.data?.cards[c.key];
        return (
          <button
            key={c.key}
            type="button"
            aria-pressed={on}
            onClick={() => onPick(c)}
            className={cn(
              "flex flex-col gap-0.5 rounded-[10px] bg-surface px-3.5 py-3 text-left",
              on ? "border-2 border-brand shadow-[0_1px_0_var(--color-brand)]" : "border border-line hover:border-field-hover-border"
            )}
          >
            <span className="flex items-center gap-2 text-[13px] font-semibold text-ink">
              <span aria-hidden className={cn("size-2 rounded-full", c.dot)} />
              {c.label}
            </span>
            <span className="text-[22px] leading-tight font-bold text-ink tabular-nums">{fig ? fig.count : "…"}</span>
            <span className="text-xs text-ink-muted tabular-nums">{fig ? formatMoney(fig.value_usd) : " "}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Search, Everyone / My initiatives, team and close date on the line; the rest under
 *  "More filters"; every active filter as a removable chip. */
export function InitiativeListToolbar({
  filter,
  api,
  me,
  patch,
  setFilter,
  onReset,
}: {
  filter: UrlFilter;
  api: UrlFilter;
  me?: string;
  patch: (changes: UrlFilter) => void;
  setFilter: (next: UrlFilter) => void;
  onReset: () => void;
}) {
  const cfg = useConfig().data;
  const structure = useSalesStructure().data;
  const owners = useUsersByIds([filter.owner_id]);
  const [term, setTerm] = React.useState(filter.search ?? "");
  const debounced = useDebouncedValue(term, 300);
  React.useEffect(() => {
    if ((filter.search ?? "") !== debounced) patch({ search: debounced });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only react to the debounced term
  }, [debounced]);
  // Reset (or a chip) clearing the search also clears the box: adjust state while
  // rendering when the URL value changes (React's recommended pattern, no effect).
  const [seenSearch, setSeenSearch] = React.useState(filter.search ?? "");
  if ((filter.search ?? "") !== seenSearch) {
    setSeenSearch(filter.search ?? "");
    if (!filter.search) setTerm("");
  }

  const classes = activeClassifications(structure);
  const chosen = Object.fromEntries((filter.cls ?? "").split(",").filter(Boolean).map((p) => p.split(":") as [string, string]));
  const setCls = (clsId: string, valueId: string) => {
    const next = { ...chosen, [clsId]: valueId };
    if (!valueId) delete next[clsId];
    patch({ cls: Object.entries(next).map(([k, v]) => `${k}:${v}`).join(",") });
  };
  const regions = (structure?.regions ?? []).filter((r) => !filter.geography_id || r.geography_id === filter.geography_id);
  const chips = filterChips(filter, api, {
    cfg,
    structure,
    me,
    userName: (id) => owners.data?.find((u) => u.id === id)?.full_name ?? "selected",
  });
  const mine = !!me && filter.owner_id === me;

  const lookupSelect = (key: "lead_type_id" | "lead_source_id" | "business_category_id", category: "LEAD_TYPE" | "LEAD_SOURCE" | "BUSINESS_CATEGORY", label: string) => (
    <MoreFilterField label={label} htmlFor={`f-${key}`}>
      <NativeSelect id={`f-${key}`} className="h-9 text-sm" value={filter[key] ?? ""} onChange={(e) => patch({ [key]: e.target.value })}>
        <option value="">{label} [All]</option>
        {lookupsOf(cfg, category).map((l) => (
          <option key={l.id} value={l.id}>
            {l.label}
          </option>
        ))}
      </NativeSelect>
    </MoreFilterField>
  );

  return (
    <FilterToolbar
      className="mb-3"
      active={chips.length > 0}
      onReset={onReset}
      chips={chips.map((c) => ({ ...c, onRemove: () => setFilter(withoutChip(filter, c.key)) }))}
      moreCount={9 + classes.length}
      more={
        <>
          <MoreFilterField label="Sub-stage" htmlFor="f-sub">
            <NativeSelect id="f-sub" className="h-9 text-sm" value={filter.sub_stage_id ?? ""} onChange={(e) => patch({ sub_stage_id: e.target.value })}>
              <option value="">Sub-stage [All]</option>
              {(cfg?.sub_stages ?? [])
                .filter((s) => !api.main_status || s.main_status === api.main_status)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {api.main_status ? s.name : `${s.main_status} · ${s.name}`}
                  </option>
                ))}
            </NativeSelect>
          </MoreFilterField>
          <MoreFilterField label="Funnel code" htmlFor="f-funnel">
            <NativeSelect id="f-funnel" className="h-9 text-sm" value={filter.funnel_code ?? ""} onChange={(e) => patch({ funnel_code: e.target.value })}>
              <option value="">Funnel code [All]</option>
              {FUNNEL_CODES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </NativeSelect>
          </MoreFilterField>
          <MoreFilterField label="State" htmlFor="f-state">
            <NativeSelect id="f-state" className="h-9 text-sm" value={api.state ?? ""} onChange={(e) => patch({ state: e.target.value || "any" })}>
              <option value="">State [All]</option>
              {STATES.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </NativeSelect>
          </MoreFilterField>
          <MoreFilterField label="Owner" htmlFor="f-owner">
            <ResourcePicker id="f-owner" className="h-9 text-sm" value={filter.owner_id || null} onChange={(id) => patch({ owner_id: id ?? "" })} roleCodes={SELLERS} placeholder="Owner [All]" activeOnly={false} />
          </MoreFilterField>
          <MoreFilterField label="Geography" htmlFor="f-geo">
            <NativeSelect id="f-geo" className="h-9 text-sm" value={filter.geography_id ?? ""} onChange={(e) => patch({ geography_id: e.target.value, region_id: "" })}>
              <option value="">Geography [All]</option>
              {(structure?.geographies ?? []).map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </NativeSelect>
          </MoreFilterField>
          <MoreFilterField label="Region" htmlFor="f-region">
            <NativeSelect id="f-region" className="h-9 text-sm" value={filter.region_id ?? ""} onChange={(e) => patch({ region_id: e.target.value })}>
              <option value="">Region [All]</option>
              {regions.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </NativeSelect>
          </MoreFilterField>
          {lookupSelect("lead_type_id", "LEAD_TYPE", "Lead type")}
          {lookupSelect("lead_source_id", "LEAD_SOURCE", "Lead source")}
          {lookupSelect("business_category_id", "BUSINESS_CATEGORY", "Business category")}
          {classes.map((c) => (
            <MoreFilterField key={c.id} label={c.name} htmlFor={`f-cls-${c.id}`}>
              <NativeSelect id={`f-cls-${c.id}`} className="h-9 text-sm" value={chosen[c.id] ?? ""} onChange={(e) => setCls(c.id, e.target.value)}>
                <option value="">{c.name} [All]</option>
                {selectableValues(c, chosen).map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </NativeSelect>
            </MoreFilterField>
          ))}
        </>
      }
    >
      <SearchFilter aria-label="Search initiatives" placeholder="Search ID, name, account or owner" value={term} onChange={(e) => setTerm(e.target.value)} />
      <div role="group" aria-label="Owner" className="flex h-9 overflow-hidden rounded-md border border-field-border">
        {[
          { label: "Everyone", on: !filter.owner_id, value: "" },
          { label: "My initiatives", on: mine, value: me ?? "" },
        ].map((o) => (
          <button
            key={o.label}
            type="button"
            aria-pressed={o.on}
            disabled={o.label === "My initiatives" && !me}
            onClick={() => patch({ owner_id: o.value })}
            className={cn("px-3 text-[13px]", o.on ? "bg-brand font-semibold text-white" : "bg-surface font-medium text-ink-body")}
          >
            {o.label}
          </button>
        ))}
      </div>
      <SelectFilter aria-label="Sales team" value={filter.sales_team_id ?? ""} onChange={(e) => patch({ sales_team_id: e.target.value })}>
        <option value="">Sales team [All]</option>
        {(structure?.teams ?? []).map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
      </SelectFilter>
      <SelectFilter width="xl" aria-label="Expected close" value={filter.expected_period ?? ""} onChange={(e) => patch({ expected_period: e.target.value })}>
        {periodOptions(cfg).map((o) => (
          <option key={o.value} value={o.value}>
            {o.value ? `Close: ${o.label.trim()}` : "Expected close [All]"}
          </option>
        ))}
      </SelectFilter>
    </FilterToolbar>
  );
}
