"use client";

import * as React from "react";
import { ChevronDown, Download, SlidersHorizontal } from "lucide-react";

import { BADGE_BELOW_1480, ICON_BELOW_1480, LABEL_BELOW_1480 } from "@/components/forms/filter-toolbar";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { UrlFilter } from "@/hooks/use-url-filter";
import { CATEGORY_KEY, type CloseScope, type ForecastCategory } from "@/lib/api/analytics";
import { currentFy, useConfig } from "@/lib/api/config";
import { activeClassifications, useSalesStructure } from "@/lib/api/sales-structure";
import { cn } from "@/lib/utils";
import { CATEGORY_CODE, CodePill, Swatch } from "@/components/shared/glass-kit";
import { useSession } from "@/stores/session";

const CATEGORY_SWATCH: Record<ForecastCategory, string> = {
  Commit: "bg-forecast-commit",
  "Best case": "bg-forecast-best",
  Pipeline: "bg-forecast-pipeline",
};

const CATEGORIES: ForecastCategory[] = ["Commit", "Best case", "Pipeline"];
// Keys that only drive the page (list tab / sort / paging), never "a filter is set".
const UI_KEYS = ["tab", "sort", "skip"];

const PILL =
  "relative inline-flex h-10 items-center rounded-pill border bg-glass shadow-card transition-colors hover:bg-surface focus-within:border-field-focus";

/** Label + native select inside one pill (non-people lookups only; people use ResourcePicker). */
function PillSelect({
  label,
  set,
  children,
  ...props
}: { label: string; set: boolean } & React.ComponentProps<"select">) {
  return (
    <label className={cn(PILL, set ? "border-forecast-commit bg-surface" : "border-surface")}>
      <span className="pl-3.5 text-sm whitespace-nowrap text-ink-muted">{label}</span>
      <select
        aria-label={label}
        className="h-full max-w-44 cursor-pointer appearance-none truncate border-0 bg-transparent pr-8 pl-1.5 text-sm font-medium text-ink outline-none"
        {...props}
      >
        {children}
      </select>
      <ChevronDown aria-hidden className="pointer-events-none absolute right-3 size-3.5 text-ink-muted" />
    </label>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="border-b border-line pb-3 last:border-0 last:pb-0">
      <h4 className="mb-2 text-sm font-medium text-ink-muted">{title}</h4>
      <div className="flex flex-col gap-1.5">{children}</div>
    </div>
  );
}

/** The dashboards' one filter row (spec 11.1: both dashboards use common filters); the charts and tables below
 *  it respond (on Pipeline the header KPIs above it don't: a snapshot, decision 2026-11-24). Sticky under the app header, glass once stuck. Region and classifications live in More
 *  filters beside the UX's geography; `categories` adds the forecast-category filter and `closeChoices` the
 *  Fiscal year list's Close: Older / Not set / All dates (Pipeline only, decision 2026-11-24, as on the Sales
 *  Opportunities list). Picking one of those or a quarter clears the other: they are one choice of close dates. */
export function DashboardToolbar({
  filter,
  onChange,
  currentQuarter,
  onExport,
  quarterLabel = "Close quarter",
  categories = false,
  closeChoices = false,
}: {
  filter: UrlFilter;
  onChange: (next: UrlFilter) => void;
  currentQuarter: number | null;
  onExport: () => void;
  quarterLabel?: string;
  categories?: boolean;
  closeChoices?: boolean;
}) {
  const corporate = useSession((s) => s.user?.user_type === "CORPORATE");
  const cfg = useConfig().data;
  const structure = useSalesStructure().data;
  const classifications = activeClassifications(structure);
  const fy = cfg?.financial_years.find((f) => f.id === filter.fy_id) ?? currentFy(cfg);
  const close = closeChoices ? ((filter.close ?? "") as CloseScope | "") : "";
  // Older = before the earliest year, since every configured year has its own entry (backend close_window).
  const oldest = [...(cfg?.financial_years ?? [])].sort((a, b) => a.start_date.localeCompare(b.start_date))[0];
  const quarter = filter.quarter ? Number(filter.quarter) : 0;
  const cats = (filter[CATEGORY_KEY] ?? "").split(",").filter(Boolean);
  const chosen = Object.fromEntries(
    (filter.cls ?? "").split(",").filter(Boolean).map((p) => p.split(":") as [string, string]),
  );
  const moreCount =
    [filter.geography_id, filter.region_id].filter(Boolean).length + cats.length + Object.keys(chosen).length;
  const anySet = Object.entries(filter).some(([k, v]) => v && !UI_KEYS.includes(k));

  const set = (patch: UrlFilter) => onChange({ ...filter, ...patch });
  const toggleCat = (c: string, on: boolean) =>
    set({ [CATEGORY_KEY]: CATEGORIES.filter((x) => (x === c ? on : cats.includes(x))).join(",") });
  const setCls = (clsId: string, valueId: string) => {
    const next = { ...chosen, [clsId]: valueId };
    if (!valueId) delete next[clsId];
    set({ cls: Object.entries(next).map(([k, v]) => `${k}:${v}`).join(",") });
  };
  const regions = (structure?.regions ?? []).filter((r) => !filter.geography_id || r.geography_id === filter.geography_id);

  // Glass background only once the bar sticks (the sentinel above it scrolls out of view).
  const sentinel = React.useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = React.useState(false);
  React.useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setStuck(!e.isIntersecting), { rootMargin: `-${(window.matchMedia("(min-width: 768px)").matches ? 0 : 56) + 1}px 0px 0px 0px` });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <>
      <div ref={sentinel} aria-hidden className="h-px" />
      <div
        role="toolbar"
        aria-label="Filters"
        className={cn(
          "sticky top-14 md:top-0 z-20 -mx-4 mb-4 flex flex-wrap items-center gap-2 border-b px-4 py-2.5 transition-colors sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8",
          stuck ? "border-line bg-glass-bar backdrop-blur-[var(--blur-bar)]" : "border-transparent",
        )}
      >
        <PillSelect
          label="Fiscal year"
          set={Boolean(close)}
          value={close ? `close:${close}` : (fy?.id ?? "")}
          onChange={(e) => {
            const v = e.target.value;
            set(v.startsWith("close:") ? { close: v.slice(6), fy_id: "", quarter: "", skip: "" } : { fy_id: v, close: "", skip: "" });
          }}
        >
          {(cfg?.financial_years ?? []).map((f) => (
            <option key={f.id} value={f.id}>
              {f.label}
            </option>
          ))}
          {closeChoices ? (
            <>
              {oldest ? <option value="close:older">Close: Older (before {oldest.label})</option> : null}
              <option value="close:none">Close: Not scheduled</option>
              <option value="close:all">Close: All dates</option>
            </>
          ) : null}
        </PillSelect>

        <div role="radiogroup" aria-label={quarterLabel} className="inline-flex h-10 gap-0.5 rounded-pill bg-glass p-[3px] shadow-card">
          {[0, 1, 2, 3, 4].map((q) => {
            // Under Older / Not scheduled / All dates no quarter applies; picking one goes back to the year's dates.
            const on = !close && quarter === q;
            return (
              <button
                key={q}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => set({ quarter: q ? String(q) : "", close: "", skip: "" })}
                className={cn(
                  "rounded-pill px-3.5 text-sm whitespace-nowrap transition-colors",
                  on ? "bg-brand font-medium text-white" : "text-ink-body hover:text-ink",
                )}
              >
                {q ? `Q${q}` : "Full year"}
                {q && q === currentQuarter ? (
                  <small className={cn("ml-1 text-2xs font-normal", on ? "text-sky" : "text-ink-muted")}>now</small>
                ) : null}
              </button>
            );
          })}
        </div>

        {/* Corporate Users view across the organization and have no team to pick from (decision 2026-12-08). */}
        {corporate ? null : (
          <>
            <div className={cn(PILL, "pl-3.5", filter.manager_id ? "border-forecast-commit bg-surface" : "border-surface")}>
              <span className="text-sm text-ink-muted">Manager</span>
              <div className="w-44">
                {/* Owned by this person or anyone reporting to them (the reporting hierarchy replaced sales teams). */}
                <ResourcePicker
                  className="h-9 border-0 bg-transparent text-sm"
                  value={filter.manager_id || null}
                  onChange={(id) => set({ manager_id: id ?? "", skip: "" })}
                  userType="SALES"
                  team="managers"
                  placeholder="All"
                />
              </div>
            </div>

            <div className={cn(PILL, "pl-3.5", filter.owner_id ? "border-forecast-commit bg-surface" : "border-surface")}>
              <span className="text-sm text-ink-muted">Owner</span>
              <div className="w-44">
                <ResourcePicker
                  className="h-[38px] border-0 bg-transparent pl-1.5 text-sm font-medium shadow-none hover:bg-transparent"
                  value={filter.owner_id || null}
                  onChange={(id) => set({ owner_id: id ?? "", skip: "" })}
                  // Anyone who can create (so own) opportunities, not only Sales Users: a CRM Admin owns deals too.
                  permission="opportunity.create"
                  team="members"
                  placeholder="All owners"
                />
              </div>
            </div>
          </>
        )}

        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              className={cn(
                "relative inline-flex h-10 items-center gap-2 rounded-pill border border-field-border bg-surface px-3.5 text-sm font-medium text-ink-body shadow-card hover:border-table-header-border hover:text-ink",
                ICON_BELOW_1480,
              )}
            >
              <SlidersHorizontal className="size-4" aria-hidden />
              <span className={LABEL_BELOW_1480}>More filters</span>
              {moreCount ? (
                <span className={cn("inline-grid h-[18px] min-w-[18px] place-items-center rounded-control bg-forecast-commit px-[5px] text-2xs font-semibold text-white", BADGE_BELOW_1480)}>
                  {moreCount}
                </span>
              ) : null}
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" className="flex w-72 flex-col gap-3 p-3.5">
            <Group title="Geography">
              <select
                aria-label="Geography"
                value={filter.geography_id ?? ""}
                onChange={(e) => set({ geography_id: e.target.value, region_id: "", skip: "" })}
                className="h-10 rounded-control border border-field-border bg-field-bg px-2.5 text-sm"
              >
                <option value="">All geographies</option>
                {(structure?.geographies ?? []).map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
              <select
                aria-label="Region"
                value={filter.region_id ?? ""}
                onChange={(e) => set({ region_id: e.target.value, skip: "" })}
                className="h-10 rounded-control border border-field-border bg-field-bg px-2.5 text-sm"
              >
                <option value="">All regions</option>
                {regions.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </Group>
            {categories ? (
            <Group title="Forecast category">
              {CATEGORIES.map((c) => (
                <label key={c} className="flex cursor-pointer items-center gap-2 text-sm text-ink-body">
                  <Checkbox checked={cats.includes(c)} onCheckedChange={(v) => toggleCat(c, v === true)} />
                  <Swatch className={CATEGORY_SWATCH[c]} />
                  {c}
                  <CodePill code={CATEGORY_CODE[c]} />
                </label>
              ))}
            </Group>
            ) : null}
            {classifications.length ? (
              <Group title="Classifications">
                {classifications.map((c) => (
                  <select
                    key={c.id}
                    aria-label={c.name}
                    value={chosen[c.id] ?? ""}
                    onChange={(e) => setCls(c.id, e.target.value)}
                    className="h-10 rounded-control border border-field-border bg-field-bg px-2.5 text-sm"
                  >
                    <option value="">All {c.name.toLowerCase()}</option>
                    {c.values.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                ))}
              </Group>
            ) : null}
            {moreCount ? (
              <button
                type="button"
                onClick={() => set({ geography_id: "", region_id: "", [CATEGORY_KEY]: "", cls: "", skip: "" })}
                className="self-end text-sm font-medium text-link hover:underline"
              >
                Clear
              </button>
            ) : null}
          </PopoverContent>
        </Popover>

        {anySet ? (
          <button
            type="button"
            onClick={() => onChange({})}
            className="h-10 rounded-pill px-3.5 text-sm font-medium text-ink-muted hover:bg-brand-wash hover:text-ink"
          >
            Reset
          </button>
        ) : null}

        <span className="flex-1" />
        <button
          type="button"
          onClick={onExport}
          className={cn(
            "inline-flex h-10 items-center gap-2 rounded-pill bg-brand px-3.5 text-sm font-medium text-white hover:bg-brand-hover",
            ICON_BELOW_1480,
          )}
        >
          <Download className="size-4" aria-hidden />
          <span className={LABEL_BELOW_1480}>Export</span>
        </button>
      </div>
    </>
  );
}
