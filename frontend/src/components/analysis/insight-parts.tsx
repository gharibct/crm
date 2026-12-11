"use client";

import { X } from "lucide-react";

import type { UrlFilter } from "@/hooks/use-url-filter";
import { selectedOf, type Facet, type QuarterKpi } from "@/lib/api/analysis";
import { cn } from "@/lib/utils";
import { nextSelection } from "./filter-panel";

/** Every filter applied (from the URL or by default), one removable chip per value. `fixed` says which can't be
 *  removed (the mandatory financial year; Sales Insights' Weighted Pipeline always counts Open). */
export function Chips({
  facets,
  fixed,
  filter,
  patch,
}: {
  facets: Facet[];
  fixed: (key: string) => boolean;
  filter: UrlFilter;
  patch: (c: UrlFilter) => void;
}) {
  // Every applied selection, defaults included and shown the same way (user decision 2026-12-11): each can be
  // removed, except the financial year. What is shown is in the page heading, not here.
  const chips: { key: string; label: string; remove?: () => void }[] = [];
  for (const f of facets) {
    const picked = f.values.filter((x) => x.selected).map((x) => x.value);
    for (const v of f.values.filter((x) => x.selected)) {
      chips.push({
        key: `${f.key}=${v.value}`,
        label: `${f.label}: ${v.label}`,
        remove: fixed(f.key) ? undefined : () => patch(nextSelection(filter, f.key, picked, v.value)),
      });
    }
  }
  if (!chips.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs font-medium text-ink-body">Showing</span>
      {chips.map((c) => (
        <span key={c.key} className={cn("inline-flex h-7 items-center gap-1.5 rounded-pill bg-brand text-xs text-white", c.remove ? "pr-1.5 pl-2.5" : "px-2.5")}>
          {c.label}
          {c.remove ? (
            <button
              type="button"
              onClick={c.remove}
              aria-label={`Remove filter ${c.label}`}
              className="grid size-[18px] place-items-center rounded-full bg-on-dark-soft hover:bg-white/30"
            >
              <X className="size-3" aria-hidden />
            </button>
          ) : null}
        </span>
      ))}
    </div>
  );
}

/** Total and (one year selected) the four quarters; no increase / decrease indicators (user decision 2026-12-11).
 *  The total sits on a tinted card like the Sales Pipeline forecast; a quarter tile's bar is its size against the
 *  largest quarter. Selecting a quarter includes or excludes it. */
export function KpiStrip({
  heading,
  total,
  chip,
  fyLabel,
  priorLabel,
  priorTotal,
  quarters,
  format,
  filter,
  patch,
}: {
  /** What the total counts, in words ("Won", "Open leads"). */
  heading: string;
  total: number;
  /** A small pill beside the total ("12 deals"); omit when it would only repeat the total. */
  chip?: string;
  fyLabel: string;
  priorLabel: string | null;
  priorTotal: number | null;
  quarters: QuarterKpi[];
  format: (n: number) => string;
  filter: UrlFilter;
  patch: (c: UrlFilter) => void;
}) {
  const tile = "rounded-card border border-glass-line bg-glass-card p-4 shadow-card backdrop-blur-[var(--blur-card)]";
  const chosen = selectedOf(filter, "quarter");
  const toggleQuarter = (n: number) => {
    const v = String(n);
    const next = chosen.includes(v) ? chosen.filter((x) => x !== v) : [...chosen, v];
    patch({ quarter: next.length === 4 ? "" : next.join(","), skip: "" });
  };
  const top = Math.max(...quarters.map((q) => q.total), 0) || 1;
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-6">
      <div className="flex min-w-0 flex-col justify-between rounded-card border border-glass-line bg-tint p-5 shadow-card xl:col-span-2">
        <div className="text-sm font-medium text-ink-body">{heading}</div>
        <div className="mt-2 flex items-baseline gap-2">
          <span className="text-5xl leading-none font-normal tracking-[-.035em] text-ink tabular-nums">{format(total)}</span>
          {chip ? (
            <span className="inline-flex h-5 items-center rounded-pill bg-ice px-[7px] text-2xs font-semibold text-forecast-commit">{chip}</span>
          ) : null}
        </div>
        <div className="mt-2 text-xs text-ink-muted">
          {fyLabel}
          {priorLabel ? (
            <>
              {" · "}
              {priorLabel}: <b className="font-medium text-ink-body">{format(priorTotal ?? 0)}</b>
            </>
          ) : null}
        </div>
      </div>
      {quarters.map((q) => (
        <button
          key={q.quarter}
          type="button"
          aria-pressed={q.selected}
          title={q.selected ? `Exclude ${q.label}` : `Include ${q.label}`}
          onClick={() => toggleQuarter(q.quarter)}
          className={cn(tile, "flex flex-col text-left transition-opacity hover:bg-glass-soft", !q.selected && "opacity-50 hover:opacity-80")}
        >
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-ink">{q.label}</span>
            <span className="text-ink-muted">{q.selected ? "Included" : "Excluded"}</span>
          </div>
          <div className="mt-2 text-2xl font-normal tracking-tight text-ink tabular-nums">{format(q.total)}</div>
          <div className="mt-3 h-1 overflow-hidden rounded-pill bg-brand-wash">
            <div className="h-full rounded-pill bg-forecast-commit" style={{ width: `${(q.total / top) * 100}%` }} />
          </div>
        </button>
      ))}
    </div>
  );
}
