"use client";

import * as React from "react";
import { ChevronDown, Search, SlidersHorizontal } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import type { UrlFilter } from "@/hooks/use-url-filter";
import { selectedOf, useFacetSearch, withSelection, type Facet, type FacetValue } from "@/lib/api/analysis";
import { cn } from "@/lib/utils";

/** The filter change for ticking / unticking `value`: the year is single (picking one replaces it; it can't be
 *  unticked); Deal status (Lead status on Lead Insights) left empty means every status ("any"), not the default. */
export function nextSelection(filter: UrlFilter, key: string, selected: string[], value: string): UrlFilter {
  if (key === "fy") return { ...withSelection(filter, "fy", [value]), skip: "" };
  const next = selected.includes(value) ? selected.filter((v) => v !== value) : [...selected.filter((v) => v !== "any"), value];
  return clearOr(filter, key, next);
}

export function clearSelection(filter: UrlFilter, key: string): UrlFilter {
  return clearOr(filter, key, []);
}

/** The groups with a default selection (Won, Open) that "any" replaces once every box is cleared. */
const STATUS_GROUPS = ["outcome", "status"];

function clearOr(filter: UrlFilter, key: string, next: string[]): UrlFilter {
  if (STATUS_GROUPS.includes(key) && !next.length) return { [key]: "any", skip: "" };
  return withSelection(filter, key, next);
}

/** Longer lists get a search box and scroll inside the group; nothing is hidden behind "Show all". */
const SHORT_LIST = 8;
/** Short fixed lists sit in a compact grid (as the sample's quarters). */
const GRID: Record<string, string> = { quarter: "grid grid-cols-2", outcome: "grid grid-cols-2", month: "grid grid-cols-3" };

/** The left panel: one collapsible group per filter. Ticking values narrows the page (values within a group are
 *  OR-ed, groups AND-ed). No figures beside the values (user decision 2026-12-11): the page's tiles and summary
 *  carry the numbers. */
export function FilterPanel({
  facets,
  groups,
  filter,
  patch,
  stale,
  updating,
  onChoose,
  onReset,
  useSearch = useFacetSearch,
}: {
  facets: Facet[];
  groups: string[];
  filter: UrlFilter;
  patch: (changes: UrlFilter) => void;
  /** `facets` are from before the latest click: show the clicked state at once instead of waiting for the answer. */
  stale: boolean;
  /** The figures are being refreshed. */
  updating: boolean;
  /** Omitted: the page has a fixed list of filters, so there is nothing to choose. */
  onChoose?: () => void;
  onReset: () => void;
  /** One long list narrowed by name on the server (the page's own endpoint). */
  useSearch?: typeof useFacetSearch;
}) {
  const byKey = new Map(facets.map((f) => [f.key, f]));
  // A group with an active filter is always shown, even when not chosen.
  const active = facets.filter((f) => selectedOf(filter, f.key).length && !groups.includes(f.key)).map((f) => f.key);
  // The financial year is mandatory, so its group always shows (first, unless the user placed it).
  const order = groups.includes("fy") ? [...groups, ...active] : ["fy", ...groups, ...active];
  const shown = order.map((k) => byKey.get(k)).filter((f): f is Facet => !!f);
  // One glass card with divided groups (as the Sales Pipeline cards; user decision 2026-12-11: smaller text and a
  // narrower column), sticky beside the results on wide screens.
  return (
    <aside
      aria-label="Filters"
      className="flex min-w-0 flex-col rounded-card border border-glass-line bg-glass-card shadow-card backdrop-blur-[var(--blur-card)] lg:sticky lg:top-4"
    >
      <div className="flex items-center gap-1 px-4 pt-3.5 pb-2.5">
        <h2 className="text-sm font-semibold text-ink">Filters</h2>
        {updating ? (
          <span role="status" className="inline-flex items-center gap-1.5 text-xs text-ink-muted">
            <i aria-hidden className="size-1.5 animate-pulse rounded-full bg-success-strong" />
            Updating…
          </span>
        ) : null}
        <button type="button" onClick={onReset} className="ml-auto rounded-md px-1.5 py-0.5 text-xs font-medium text-link hover:bg-brand-wash">
          Reset
        </button>
      </div>
      {shown.map((facet) => (
        <FacetGroup key={facet.key} facet={facet} filter={filter} patch={patch} stale={stale} useSearch={useSearch} />
      ))}
      {onChoose ? (
        <div className="border-t border-line-soft px-3 py-2.5">
          <Button variant="ghost" size="sm" className="w-full justify-start text-xs text-ink-body" onClick={onChoose}>
            <SlidersHorizontal className="size-3.5" /> Choose filters
          </Button>
        </div>
      ) : null}
    </aside>
  );
}

function FacetGroup({
  facet,
  filter,
  patch,
  stale,
  useSearch,
}: {
  facet: Facet;
  filter: UrlFilter;
  patch: (changes: UrlFilter) => void;
  stale: boolean;
  useSearch: typeof useFacetSearch;
}) {
  // The selection as applied: the server marks defaults too (the current year, Outcome = Won) that the URL leaves out.
  const served = facet.values.filter((v) => v.selected).map((v) => v.value);
  // Until the answer to a click arrives the server's marks are the previous ones, so the box would not change and the
  // click would look ignored: read the choice from the URL instead (only the year and the status have a default
  // when the URL says nothing).
  const fromUrl = selectedOf(filter, facet.key).filter((v) => v !== "any");
  const hasDefault = facet.key === "fy" || STATUS_GROUPS.includes(facet.key);
  const selected = stale && !(hasDefault && !fromUrl.length && !(filter[facet.key] ?? "")) ? fromUrl : served;
  const [open, setOpen] = React.useState(true);
  const [search, setSearch] = React.useState("");
  const found = useSearch(filter, facet.key, search);
  const long = !GRID[facet.key] && (facet.values.length > SHORT_LIST || facet.more > 0);
  // Every value is listed (user decision 2026-12-11); one with nothing under the other filters is disabled.
  // Inactive values aren't listed (user decision 2026-12-11): the server adds one "Inactive" option, at the end, that
  // selects every record whose value is inactive (like "Not set").
  const values: FacetValue[] = search.trim() && found.data ? found.data.values : facet.values;
  // Financial year: mandatory and single (user decision 2026-12-11), so it works as a radio list.
  const isFy = facet.key === "fy";
  const toggle = (value: string) => patch(nextSelection(filter, facet.key, selected, value));

  return (
    <section className="border-t border-line-soft px-4 py-2.5">
      <button
        type="button"
        className="flex w-full items-center gap-2 text-left"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="text-2xs font-semibold tracking-wide text-ink-muted uppercase">{facet.label}</span>
        {selected.length ? (
          <span className="rounded-pill bg-brand px-1.5 text-2xs font-semibold text-white">{selected.length}</span>
        ) : null}
        <ChevronDown className={cn("ml-auto size-4 text-ink-muted transition-transform", !open && "-rotate-90")} />
      </button>
      {!open ? null : (
        <div className="mt-1.5 flex flex-col gap-1">
          {!facet.applies ? <p className="text-xs text-ink-muted">Doesn&apos;t apply to this choice.</p> : null}
          {long ? (
            <div className="relative mb-1">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-field-icon" />
              <Input
                aria-label={`Search ${facet.label}`}
                className="h-7 pl-8 text-xs"
                placeholder={`Search ${facet.label.toLowerCase()}`}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          ) : null}
          {values.length === 0 ? <p className="text-xs text-ink-muted">No values.</p> : null}
          <div className={cn(GRID[facet.key] ?? "flex flex-col", !GRID[facet.key] && long && "max-h-56 overflow-y-auto pr-1")}>
            {values.map((v) => {
              const on = selected.includes(v.value);
              // A ticked value stays clickable so it can be cleared.
              const off = !v.available && !on && !isFy; // any year may be picked, even an empty one
              return (
                <label
                  key={v.value}
                  title={off ? "Nothing matches with the other filters" : v.label}
                  className={cn(
                    "flex items-center gap-2 rounded-md px-1 py-[3px] text-xs",
                    off ? "cursor-not-allowed text-ink-muted opacity-60" : "cursor-pointer text-ink-body hover:bg-brand-wash/70",
                  )}
                >
                  <Checkbox className={cn("size-3.5", isFy && "rounded-full")} role={isFy ? "radio" : undefined} checked={on} disabled={off} onCheckedChange={() => toggle(v.value)} />
                  <span className="min-w-0 flex-1 truncate">{v.label}</span>
                </label>
              );
            })}
          </div>
          {!search.trim() && facet.more ? (
            <p className="px-1 text-xs text-ink-muted">{facet.more} more: search to find them.</p>
          ) : null}
          {selected.length && !isFy ? (
            <button
              type="button"
              className="self-start px-1 text-xs text-link hover:underline"
              onClick={() => patch(clearSelection(filter, facet.key))}
            >
              Clear
            </button>
          ) : null}
        </div>
      )}
    </section>
  );
}
