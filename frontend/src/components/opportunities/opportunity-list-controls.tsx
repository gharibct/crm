"use client";

import * as React from "react";

import { FilterToolbar, MoreFilterField, SearchFilter, SegmentFilter, SelectFilter } from "@/components/forms/filter-toolbar";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { NativeSelect } from "@/components/ui/native-select";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import type { UrlFilter } from "@/hooks/use-url-filter";
import { FUNNEL_CODES, currentFy, fyQuarters, lookupsOf, periodLabel, useConfig, type ConfigBundle, type FinancialYear } from "@/lib/api/config";
import { STATES, type OpportunityListSummary, type LifecycleCard } from "@/lib/api/opportunities";
import { activeClassifications, selectableValues, useSalesStructure } from "@/lib/api/sales-structure";
import { useUsersByIds } from "@/lib/api/users";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { LIFECYCLE, filterChips, withoutChip } from "./opportunity-list-model";


/** Lifecycle (redesign): three related groups, each its own card. Open = all open + its three statuses (tinted
 *  card), Closed = won + lost, Total = everything. Counts and USD value come from the server; choosing a tile sets
 *  the state / Main Status filters. */
export function LifecycleCards({
  summary,
  active,
  onPick,
}: {
  summary: { data?: OpportunityListSummary; isError: boolean; error: unknown; refetch: () => void };
  active: LifecycleCard | null;
  onPick: (card: (typeof LIFECYCLE)[number]) => void;
}) {
  if (summary.isError) return <QueryErrorState error={summary.error as Error} onRetry={summary.refetch} />;
  const card = (key: LifecycleCard) => LIFECYCLE.find((c) => c.key === key)!;
  const fig = (key: LifecycleCard) => summary.data?.cards[key];
  const won = fig("won");
  const lost = fig("lost");
  const tile = (key: LifecycleCard, onTint = false) => {
    const c = card(key);
    const f = fig(key);
    const on = active === key;
    return (
      <button
        key={key}
        type="button"
        aria-pressed={on}
        onClick={() => onPick(c)}
        className={cn(
          "flex min-w-0 flex-col gap-1 rounded-tile p-4 text-left transition-colors",
          on ? (onTint ? "bg-surface" : "bg-brand-wash") : "hover:bg-brand-wash",
        )}
      >
        <span className="flex items-center gap-[7px] text-xs whitespace-nowrap text-ink-muted">
          <i aria-hidden className={cn("size-2 flex-none rounded-full", c.dot)} />
          {c.short}
        </span>
        <span className="text-3xl leading-[1.05] font-normal tracking-[-.03em] text-ink tabular-nums">{f ? f.count : "…"}</span>
        <span className="text-xs font-medium text-ink-body tabular-nums">{f ? formatMoney(f.value_usd) : "\u00a0"}</span>
      </button>
    );
  };
  const group = (label: string, note: string, className: string, children: React.ReactNode) => (
    <section
      aria-label={`${label} opportunities`}
      className={cn("flex min-w-0 flex-col rounded-card border border-glass-line p-2 shadow-card", className)}
    >
      <div className="flex items-baseline gap-2 px-4 pt-2.5 pb-1 text-xs font-semibold text-ink">
        {label}
        <span className="font-normal text-ink-muted">{note}</span>
      </div>
      {children}
    </section>
  );
  return (
    <>
      {group(
        "Open",
        "in progress; on hold counts nowhere until resumed",
        "bg-tint lg:col-span-7",
        <div className="grid flex-1 grid-cols-2 gap-1">
          {(["open", "on_hold"] as const).map((k) => tile(k, true))}
        </div>,
      )}
      {group(
        "Closed",
        won && lost ? `${won.count + lost.count} · ${formatMoney(won.value_usd + lost.value_usd)}` : "",
        "bg-glass-card backdrop-blur-[var(--blur-card)] lg:col-span-3",
        <div className="grid flex-1 grid-cols-2 gap-1">{(["won", "lost"] as const).map((k) => tile(k))}</div>,
      )}
      {group(
        "Total",
        "all time",
        "bg-glass-card backdrop-blur-[var(--blur-card)] lg:col-span-2",
        <div className="grid flex-1 grid-cols-1 gap-1">{tile("all")}</div>,
      )}
    </>
  );
}

/** Search, Everyone / My opportunities, team and close date on the line; the rest under
 *  "More filters"; every active filter as a removable chip. */
export function OpportunityListToolbar({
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
      <NativeSelect id={`f-${key}`} className="h-10 text-sm" value={filter[key] ?? ""} onChange={(e) => patch({ [key]: e.target.value })}>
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
      moreCount={
        ["sub_stage_id", "owner_id", "geography_id", "region_id", "lead_type_id", "lead_source_id", "business_category_id"].filter(
          (k) => k === "owner_id" ? Boolean(filter.owner_id) && filter.owner_id !== "all" && !mine : Boolean(filter[k]),
        ).length +
        (["open", "won", "lost", "any", ""].includes(api.state ?? "") ? 0 : 1) +
        Object.keys(chosen).length
      }
      more={
        <>
          <MoreFilterField label="Sub-stage" htmlFor="f-sub">
            <NativeSelect id="f-sub" className="h-10 text-sm" value={filter.sub_stage_id ?? ""} onChange={(e) => patch({ sub_stage_id: e.target.value })}>
              <option value="">Sub-stage [All]</option>
              {(cfg?.sub_stages ?? [])
                .filter((s) => s.main_status === "Opportunity")
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </NativeSelect>
          </MoreFilterField>
          <MoreFilterField label="State" htmlFor="f-state">
            <NativeSelect id="f-state" className="h-10 text-sm" value={api.state ?? ""} onChange={(e) => patch({ state: e.target.value || "any" })}>
              <option value="">State [All]</option>
              {STATES.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </NativeSelect>
          </MoreFilterField>
          <MoreFilterField label="Owner" htmlFor="f-owner">
            <ResourcePicker id="f-owner" className="h-10 text-sm" value={filter.owner_id || null} onChange={(id) => patch({ owner_id: id ?? "" })} permission="opportunity.create" placeholder="Owner [All]" />
          </MoreFilterField>
          <MoreFilterField label="Geography" htmlFor="f-geo">
            <NativeSelect id="f-geo" className="h-10 text-sm" value={filter.geography_id ?? ""} onChange={(e) => patch({ geography_id: e.target.value, region_id: "" })}>
              <option value="">Geography [All]</option>
              {(structure?.geographies ?? []).map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </NativeSelect>
          </MoreFilterField>
          <MoreFilterField label="Region" htmlFor="f-region">
            <NativeSelect id="f-region" className="h-10 text-sm" value={filter.region_id ?? ""} onChange={(e) => patch({ region_id: e.target.value })}>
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
              <NativeSelect id={`f-cls-${c.id}`} className="h-10 text-sm" value={chosen[c.id] ?? ""} onChange={(e) => setCls(c.id, e.target.value)}>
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
      <SearchFilter aria-label="Search opportunities" placeholder="Search ID, name, account, owner" value={term} onChange={(e) => setTerm(e.target.value)} />
      <SegmentFilter
        label="Whose opportunities"
        value={filter.team === "mine" ? "team" : mine ? "me" : filter.owner_id && filter.owner_id !== "all" ? "other" : "all"}
        // "all" (not empty) for Everyone, so the launch default (My opportunities) doesn't come back.
        onChange={(v) => patch({ owner_id: v === "me" ? (me ?? "") : v === "all" ? "all" : "", team: v === "team" ? "mine" : "" })}
        options={[
          { value: "all", label: "Everyone" },
          // Owned by you or anyone reporting to you, directly or indirectly (decision 2026-11-28).
          { value: "team", label: "My team" },
          { value: "me", label: "My opportunities", disabled: !me },
        ]}
      />
      <SelectFilter
        aria-label="Funnel code"
        width="sm"
        value={filter.funnel_code ?? ""}
        onChange={(e) => patch({ funnel_code: e.target.value, ...stateForFunnel(cfg, e.target.value) })}
      >
        <option value="">Funnel code [All]</option>
        {FUNNEL_CODES.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </SelectFilter>
      <SelectFilter width="xl" aria-label="Expected close" value={filter.expected_period || "any"} onChange={(e) => patch({ expected_period: e.target.value })}>
        {closeOptions(cfg, filter.expected_period).map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </SelectFilter>
    </FilterToolbar>
  );
}

/** The Expected close list (decision 2026-11-24): the current financial year first, marked (current), then the next
 *  and the previous year, each with its quarters; "Older" (closing before the previous year); "Not set" (no expected close date); "Any date". "any" is
 *  stored rather than "" so the launch default (current FY) doesn't come back. A period from a drill-down link that
 *  isn't among these (e.g. an earlier year) is kept at the end so the list still shows it. */
export function closeOptions(cfg: ConfigBundle | undefined, value: string | undefined): { value: string; label: string }[] {
  const years = [...(cfg?.financial_years ?? [])].sort((a, b) => a.start_date.localeCompare(b.start_date));
  const cur = currentFy(cfg);
  const at = cur ? years.findIndex((y) => y.id === cur.id) : -1;
  const next = at >= 0 ? years[at + 1] : undefined;
  const prev = at > 0 ? years[at - 1] : undefined;
  const out: { value: string; label: string }[] = [];
  const year = (fy: FinancialYear, note = "") => {
    out.push({ value: fy.id, label: `Close: ${fy.label}${note}` });
    for (const q of fyQuarters(fy)) out.push({ value: q.key, label: `\u00a0\u00a0\u00a0${q.label}` });
  };
  if (cur) year(cur, " (current)");
  if (next) year(next);
  if (prev) year(prev);
  const oldest = prev ?? cur;
  if (oldest) out.push({ value: `before:${oldest.id}`, label: `Close: Older (before ${oldest.label})` });
  // Records with no expected close date belong to no year; without this they'd show only under Any date.
  out.push({ value: "none", label: "Expected close: Not set" });
  out.push({ value: "any", label: "Expected close: Any date" });
  if (value && value !== "any" && !out.some((o) => o.value === value)) {
    out.push({ value, label: `Close: ${periodLabel(cfg, value) ?? "selected period"}` });
  }
  return out;
}

/** The lifecycle card a funnel code belongs to, so the list and the cards agree: L0 / L0-X are Closed Won stages and
 *  Lost the Closed Lost one, which the default "All open" would hide (0 rows under a non-zero Closed won card);
 *  L1-L3 are open opportunity stages. Derived from the configured sub-stages; nothing changes when a code spans
 *  several stage types or is cleared. */
function stateForFunnel(cfg: ConfigBundle | undefined, code: string): UrlFilter {
  const types = new Set((cfg?.sub_stages ?? []).filter((st) => st.funnel_code === code).map((st) => st.stage_type));
  if (!code || types.size !== 1) return {};
  const [type] = [...types];
  return { state: type };
}
