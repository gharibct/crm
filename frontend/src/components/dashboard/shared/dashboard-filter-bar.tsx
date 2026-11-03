"use client";

import * as React from "react";
import { SlidersHorizontal, X } from "lucide-react";

import { SelectFilter } from "@/components/forms/filter-toolbar";
import { ResourcePicker } from "@/components/forms/resource-picker";
import type { UrlFilter } from "@/hooks/use-url-filter";
import { currentFy, useConfig } from "@/lib/api/config";
import {
  activeClassifications,
  useSalesStructure,
} from "@/lib/api/sales-structure";
import { cn } from "@/lib/utils";

const SELLERS = ["SALESPERSON", "SALES_MANAGER", "SALES_HEAD"] as const;
// URL keys that only drive the page itself (list paging / sorting / tabs), never "a filter is set".
const UI_KEYS = ["view", "tab", "sort", "skip", "by"];

export type FilterChip = { key: string; label: string; clear: () => void };

function Labelled({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[11px] font-semibold tracking-wide text-ink-muted uppercase">
        {label}
      </span>
      {children}
    </div>
  );
}

/** The dashboards' filter card: FY, a quarter segment, team and one more field on the first line;
 *  the remaining filters behind "More filters"; then removable chips for everything that is set.
 *  `primary` picks the field shown on the first line (owner or geography); the other moves to More. */
export function DashboardFilterBar({
  filter,
  onChange,
  currentQuarter,
  quarterLabel,
  quarterChip,
  primary,
  listChips = [],
}: {
  filter: UrlFilter;
  onChange: (next: UrlFilter) => void;
  currentQuarter: number | null;
  quarterLabel: string;
  quarterChip: string; // chip prefix, e.g. "Close" -> "Close: Q3 FY26-27"
  primary: "owner" | "geography";
  listChips?: FilterChip[];
}) {
  const cfg = useConfig().data;
  const structure = useSalesStructure().data;
  const classifications = activeClassifications(structure);
  const fy =
    cfg?.financial_years.find((f) => f.id === filter.fy_id) ?? currentFy(cfg);
  const chosen = Object.fromEntries(
    (filter.cls ?? "")
      .split(",")
      .filter(Boolean)
      .map((p) => p.split(":") as [string, string]),
  );
  const moreActive =
    [
      primary === "owner" ? filter.geography_id : filter.owner_id,
      filter.region_id,
    ].filter(Boolean).length + Object.keys(chosen).length;
  const [showMore, setShowMore] = React.useState(moreActive > 0);

  const set = (patch: UrlFilter) => onChange({ ...filter, ...patch });
  const setCls = (clsId: string, valueId: string) => {
    const next = { ...chosen, [clsId]: valueId };
    if (!valueId) delete next[clsId];
    set({
      cls: Object.entries(next)
        .map(([k, v]) => `${k}:${v}`)
        .join(","),
    });
  };
  const regions = (structure?.regions ?? []).filter(
    (r) => !filter.geography_id || r.geography_id === filter.geography_id,
  );
  const quarter = filter.quarter ? Number(filter.quarter) : null;
  const anySet = Object.entries(filter).some(
    ([k, v]) => v && !UI_KEYS.includes(k),
  );

  const chips: FilterChip[] = [];
  if (quarter)
    chips.push({
      key: "quarter",
      label: `${quarterChip}: Q${quarter} ${fy?.label ?? ""}`.trim(),
      clear: () => set({ quarter: "" }),
    });
  const team = structure?.teams.find((t) => t.id === filter.sales_team_id);
  if (team)
    chips.push({
      key: "team",
      label: `Team: ${team.name}`,
      clear: () => set({ sales_team_id: "" }),
    });
  const geo = structure?.geographies.find((g) => g.id === filter.geography_id);
  if (geo)
    chips.push({
      key: "geo",
      label: `Geography: ${geo.name}`,
      clear: () => set({ geography_id: "", region_id: "" }),
    });
  const region = structure?.regions.find((r) => r.id === filter.region_id);
  if (region)
    chips.push({
      key: "region",
      label: `Region: ${region.name}`,
      clear: () => set({ region_id: "" }),
    });
  for (const c of classifications) {
    const v = c.values.find((x) => x.id === chosen[c.id]);
    if (v)
      chips.push({
        key: `cls-${c.id}`,
        label: `${c.name}: ${v.name}`,
        clear: () => setCls(c.id, ""),
      });
  }
  chips.push(...listChips);

  const segment = (on: boolean) =>
    cn(
      "h-full px-3.5 text-[13px] transition-colors",
      on
        ? "bg-brand font-semibold text-white"
        : "bg-surface font-medium text-slate-700 hover:bg-table-row-hover",
    );

  const owner = (
    <div className="w-52">
      <ResourcePicker
        className="h-9 text-sm"
        value={filter.owner_id || null}
        onChange={(id) => set({ owner_id: id ?? "" })}
        roleCodes={SELLERS}
        placeholder="All owners"
        activeOnly={false}
      />
    </div>
  );
  const geography = (wide: boolean) => (
    <SelectFilter
      wrapperClassName={wide ? "w-full" : undefined}
      aria-label="Geography"
      value={filter.geography_id ?? ""}
      onChange={(e) => set({ geography_id: e.target.value, region_id: "" })}
    >
      <option value="">All</option>
      {(structure?.geographies ?? []).map((g) => (
        <option key={g.id} value={g.id}>
          {g.name}
        </option>
      ))}
    </SelectFilter>
  );

  return (
    <section
      aria-label="Filters"
      className="mb-5 flex flex-col gap-2.5 rounded-xl border border-line bg-surface px-4 py-3"
    >
      <div className="flex flex-wrap items-end gap-3">
        <Labelled label="Fiscal year">
          <SelectFilter
            width="sm"
            aria-label="Fiscal year"
            value={fy?.id ?? ""}
            onChange={(e) => set({ fy_id: e.target.value })}
          >
            {(cfg?.financial_years ?? []).map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </SelectFilter>
        </Labelled>
        <Labelled label={quarterLabel}>
          <div
            role="group"
            aria-label={quarterLabel}
            className="flex h-9 overflow-hidden rounded-lg border border-field-border"
          >
            <button
              type="button"
              aria-pressed={!quarter}
              onClick={() => set({ quarter: "" })}
              className={segment(!quarter)}
            >
              Full year
            </button>
            {[1, 2, 3, 4].map((q) => (
              <button
                key={q}
                type="button"
                aria-pressed={quarter === q}
                onClick={() => set({ quarter: String(q) })}
                className={cn(segment(quarter === q), "border-l border-line")}
              >
                Q{q}
                {currentQuarter === q ? " (now)" : ""}
              </button>
            ))}
          </div>
        </Labelled>
        <Labelled label="Sales team">
          <SelectFilter
            aria-label="Sales team"
            value={filter.sales_team_id ?? ""}
            onChange={(e) => set({ sales_team_id: e.target.value })}
          >
            <option value="">All teams</option>
            {(structure?.teams ?? []).map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </SelectFilter>
        </Labelled>
        {primary === "owner" ? (
          <Labelled label="Owner">{owner}</Labelled>
        ) : (
          <Labelled label="Geography">{geography(false)}</Labelled>
        )}
        <div className="ml-auto flex gap-2">
          <button
            type="button"
            aria-expanded={showMore}
            onClick={() => setShowMore((v) => !v)}
            className="inline-flex h-9 items-center gap-2 rounded-lg border border-field-border bg-table-row-alt px-3.5 text-sm font-medium text-ink hover:border-field-hover-border"
          >
            <SlidersHorizontal className="size-4" />
            More filters
            {moreActive ? (
              <span className="text-xs text-ink-muted">({moreActive})</span>
            ) : null}
          </button>
          <button
            type="button"
            onClick={() => onChange({})}
            disabled={!anySet}
            className="h-9 px-3 text-sm font-semibold text-link enabled:hover:underline disabled:text-ink-muted/60"
          >
            Reset
          </button>
        </div>
      </div>

      {showMore ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-2.5 border-t border-line pt-2.5">
          {primary === "owner" ? (
            <Labelled label="Geography">{geography(true)}</Labelled>
          ) : (
            <Labelled label="Owner">{owner}</Labelled>
          )}
          <Labelled label="Region">
            <SelectFilter
              wrapperClassName="w-full"
              aria-label="Region"
              value={filter.region_id ?? ""}
              onChange={(e) => set({ region_id: e.target.value })}
            >
              <option value="">All</option>
              {regions.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </SelectFilter>
          </Labelled>
          {classifications.map((c) => (
            <Labelled key={c.id} label={c.name}>
              <SelectFilter
                wrapperClassName="w-full"
                aria-label={c.name}
                value={chosen[c.id] ?? ""}
                onChange={(e) => setCls(c.id, e.target.value)}
              >
                <option value="">All</option>
                {c.values.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </SelectFilter>
            </Labelled>
          ))}
        </div>
      ) : null}

      {chips.length ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-ink-muted">Showing:</span>
          {chips.map((c) => (
            <button
              key={c.key}
              type="button"
              onClick={c.clear}
              aria-label={`Remove filter ${c.label}`}
              className="inline-flex h-7 items-center gap-1.5 rounded-full border border-chip-border bg-chip-bg px-2.5 text-xs font-semibold text-chip-hover-fg hover:border-chip-hover-border hover:bg-chip-hover-bg"
            >
              {c.label}
              <X className="size-3" aria-hidden />
            </button>
          ))}
        </div>
      ) : null}
    </section>
  );
}
