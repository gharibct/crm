"use client";

import * as React from "react";
import { Search, SlidersHorizontal, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { activeDimensions, dimensionValueLabel, periodLabel, periodOptions, stageById, useConfig } from "@/lib/api/config";
import type { OppFilter, OppStatus } from "@/lib/api/opportunities";
import { unitOptions, unitPathLabel, useOrgUnits } from "@/lib/api/org";
import { useUsersByIds } from "@/lib/api/users";
import { cn } from "@/lib/utils";

const STATUS_LABEL: Record<OppStatus, string> = { open: "Open", won: "Won", lost: "Lost", closed: "Closed (won + lost)" };
const SELLER_ROLES = ["SALESPERSON", "SALES_MANAGER", "SALES_HEAD"] as const;

/** Search + period inline, everything else (owner, unit, stage, status, every
 *  configured dimension) in a Filters popover. Active filters show as chips. */
export function OpportunityFilterBar({
  filter,
  onChange,
  showSearch = true,
  right,
}: {
  filter: OppFilter;
  onChange: (f: OppFilter) => void;
  showSearch?: boolean;
  right?: React.ReactNode;
}) {
  const config = useConfig();
  const units = useOrgUnits();
  const owner = useUsersByIds([filter.owner_id]);
  const cfg = config.data;
  const set = (patch: Partial<OppFilter>) => onChange({ ...filter, ...patch });

  // Debounce typing locally; push to the URL once it settles.
  const [search, setSearch] = React.useState(filter.search ?? "");
  const debounced = useDebouncedValue(search, 300);
  React.useEffect(() => {
    if ((filter.search ?? "") !== debounced) onChange({ ...filter, search: debounced || undefined });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only react to the debounced text
  }, [debounced]);

  const chips: { key: string; label: string; value: string; clear: () => void }[] = [];
  if (filter.owner_id)
    chips.push({ key: "owner", label: "Owner", value: owner.data?.[0]?.full_name ?? "…", clear: () => set({ owner_id: undefined }) });
  if (filter.org_unit_id)
    chips.push({ key: "unit", label: "Org unit", value: unitPathLabel(units.data ?? [], filter.org_unit_id), clear: () => set({ org_unit_id: undefined }) });
  if (filter.stage_id)
    chips.push({ key: "stage", label: "Stage", value: stageById(cfg, filter.stage_id)?.name ?? "…", clear: () => set({ stage_id: undefined }) });
  if (filter.status) chips.push({ key: "status", label: "Status", value: STATUS_LABEL[filter.status], clear: () => set({ status: undefined }) });
  if (filter.quarter)
    chips.push({ key: "quarter", label: "Close quarter", value: filter.quarter === "none" ? "No close date" : periodLabel(cfg, filter.quarter), clear: () => set({ quarter: undefined }) });
  if (filter.account_id) chips.push({ key: "account", label: "Account", value: "selected", clear: () => set({ account_id: undefined }) });
  for (const [dimId, valueId] of Object.entries(filter.dims)) {
    const dim = cfg?.dimensions.find((d) => d.id === dimId);
    chips.push({
      key: dimId,
      label: dim?.name ?? "Dimension",
      value: dimensionValueLabel(cfg, valueId),
      clear: () => {
        const dims = { ...filter.dims };
        delete dims[dimId];
        set({ dims });
      },
    });
  }

  return (
    <div className="mb-5">
      <div className="flex flex-wrap items-center gap-2">
        {showSearch ? (
          <div className="relative w-72">
            <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
            <Input
              aria-label="Search opportunities"
              placeholder="Search name, ID, account, owner…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-11 pl-9"
            />
          </div>
        ) : null}
        <NativeSelect
          aria-label="Period"
          title="Open deals by expected close date, closed deals by closure date"
          value={filter.period ?? ""}
          onChange={(e) => set({ period: e.target.value || undefined })}
          wrapperClassName="w-52"
        >
          {periodOptions(cfg).map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </NativeSelect>

        <Popover>
          <PopoverTrigger asChild>
            <Button variant="outline" className="h-11">
              <SlidersHorizontal className="size-4" />
              Filters
              {chips.length ? (
                <span className="rounded-full bg-[#1a6fc4] px-1.5 text-[11px] text-white">{chips.length}</span>
              ) : null}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-[560px] max-w-[95vw]">
            <div className="grid max-h-[60vh] grid-cols-2 gap-3 overflow-y-auto">
              <div className="col-span-2">
                <span className="mb-1 block text-xs font-semibold text-slate-600">Owner</span>
                <ResourcePicker
                  value={filter.owner_id ?? null}
                  onChange={(id) => set({ owner_id: id ?? undefined })}
                  roleCodes={SELLER_ROLES}
                  activeOnly={false}
                  placeholder="Any owner"
                />
              </div>
              <PanelSelect
                label="Org unit (incl. sub-units)"
                value={filter.org_unit_id ?? ""}
                onChange={(v) => set({ org_unit_id: v || undefined })}
                options={unitOptions(units.data, true)}
              />
              <PanelSelect
                label="Stage"
                value={filter.stage_id ?? ""}
                onChange={(v) => set({ stage_id: v || undefined })}
                options={(cfg?.stages ?? []).map((s) => ({ value: s.id, label: s.name }))}
              />
              <PanelSelect
                label="Status"
                value={filter.status ?? ""}
                onChange={(v) => set({ status: (v || undefined) as OppStatus | undefined })}
                options={Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label }))}
              />
              <p className="col-span-2 mt-1 text-[11px] font-bold tracking-wider text-slate-400 uppercase">Business dimensions</p>
              {activeDimensions(cfg).map((d) => (
                <PanelSelect
                  key={d.id}
                  label={d.name}
                  value={filter.dims[d.id] ?? ""}
                  onChange={(v) => {
                    const dims = { ...filter.dims };
                    if (v) dims[d.id] = v;
                    else delete dims[d.id];
                    set({ dims });
                  }}
                  options={d.values.map((v) => ({ value: v.id, label: v.label + (v.is_active ? "" : " (inactive)") }))}
                />
              ))}
            </div>
          </PopoverContent>
        </Popover>
        {right ? <div className="ml-auto flex items-center gap-2">{right}</div> : null}
      </div>

      {chips.length ? (
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {chips.map((c) => (
            <span key={c.key} className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white py-0.5 pr-1 pl-2.5 text-xs shadow-sm">
              <span className="text-slate-500">{c.label}:</span>
              <span className="font-semibold text-slate-800">{c.value}</span>
              <button type="button" onClick={c.clear} aria-label={`Remove ${c.label} filter`} className="rounded-full p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
                <X className="size-3" />
              </button>
            </span>
          ))}
          <button
            type="button"
            onClick={() => onChange({ dims: {}, period: filter.period, search: filter.search })}
            className="ml-1 text-xs font-semibold text-[#1a6fc4] hover:underline"
          >
            Clear all
          </button>
        </div>
      ) : null}
    </div>
  );
}

function PanelSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-semibold text-slate-600">{label}</span>
      <NativeSelect value={value} onChange={(e) => onChange(e.target.value)} className={cn(value && "border-[#1a6fc4] bg-[#E8F2FC]")}>
        <option value="">Any</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </NativeSelect>
    </label>
  );
}
