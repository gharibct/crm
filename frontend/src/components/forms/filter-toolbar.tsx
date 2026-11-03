"use client";

import * as React from "react";
import { Search, SlidersHorizontal, X } from "lucide-react";

import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { cn } from "@/lib/utils";

// The list-screen filter row (ProjectGovernance Users pattern): search and combos
// on ONE line with fixed widths, wrapping only on narrow screens, and a Reset
// link at the end while any filter is set. Use it on every register screen
// instead of a grid of equal cells.
//
// Redesign 2026-11: keep 3-4 primary filters in `children`; put the rest in `more`
// (a collapsible panel behind "More filters (n)") so a screen never shows 11-13
// combos at once, and pass `chips` so every active filter, visible or hidden, can be
// removed in one click.

export type FilterChip = {
  // Stable key (usually the filter's query parameter).
  key: string;
  // "Field: value", e.g. "Team: India Enterprise".
  label: string;
  onRemove: () => void;
};

export function FilterToolbar({
  children,
  onReset,
  active = false,
  more,
  moreCount,
  defaultMoreOpen = false,
  chips,
  className,
}: {
  children: React.ReactNode;
  onReset?: () => void;
  // Shows the Reset link (true when any filter differs from its default).
  active?: boolean;
  // Secondary filters, shown in a panel under the row; wrap each in <MoreFilterField>.
  more?: React.ReactNode;
  // How many filters the panel holds, shown as "More filters (n)".
  moreCount?: number;
  defaultMoreOpen?: boolean;
  // Active filters as removable chips under the row ("Showing: ...").
  chips?: FilterChip[];
  className?: string;
}) {
  const [moreOpen, setMoreOpen] = React.useState(defaultMoreOpen);
  const panelId = React.useId();

  return (
    <div className={cn("mb-4 flex flex-col gap-3", className)}>
      <div className="flex flex-wrap items-center gap-3">
        {children}
        {more ? (
          <button
            type="button"
            aria-expanded={moreOpen}
            aria-controls={panelId}
            onClick={() => setMoreOpen((o) => !o)}
            className={cn(
              "inline-flex h-9 items-center gap-2 rounded-md border px-3 text-sm font-medium text-ink",
              moreOpen ? "border-brand bg-brand-wash" : "border-field-border bg-surface-subtle hover:border-field-hover-border"
            )}
          >
            <SlidersHorizontal className="size-4 text-ink-muted" aria-hidden />
            More filters
            {moreCount ? <span className="text-xs text-ink-muted">({moreCount})</span> : null}
          </button>
        ) : null}
        {onReset && active ? (
          <button type="button" onClick={onReset} className="ml-auto text-sm font-semibold text-link hover:underline">
            Reset
          </button>
        ) : null}
      </div>

      {more && moreOpen ? (
        <div id={panelId} className="flex flex-wrap items-end gap-3 border-t border-line-soft pt-3">
          {more}
        </div>
      ) : null}

      {chips && chips.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-ink-muted">Showing:</span>
          {chips.map((c) => (
            <button
              key={c.key}
              type="button"
              onClick={c.onRemove}
              aria-label={`Remove filter ${c.label}`}
              className="inline-flex h-7 items-center gap-1.5 rounded-full border border-chip-border bg-chip-bg px-2.5 text-xs font-semibold text-chip-fg hover:border-chip-hover-border hover:bg-chip-hover-bg hover:text-chip-hover-fg"
            >
              {c.label}
              <X className="size-3" aria-hidden />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

// A labelled slot in the "More filters" panel. Fixed widths, never an equal-cell grid.
export function MoreFilterField({
  label,
  htmlFor,
  children,
  className,
}: {
  label: string;
  htmlFor?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex w-52 flex-col gap-1", className)}>
      <label htmlFor={htmlFor} className="text-[11px] font-semibold tracking-wide text-ink-muted uppercase">
        {label}
      </label>
      {children}
    </div>
  );
}

export function SearchFilter({
  className,
  ...props
}: React.ComponentProps<typeof Input>) {
  return (
    <div className={cn("relative w-72", className)}>
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
      <Input {...props} className="h-9 pl-9 text-sm" />
    </div>
  );
}

// Width presets keep combos aligned across screens ("[All]" placeholder text,
// e.g. "Role [All]", is the convention for the empty option).
const WIDTHS = { sm: "w-36", md: "w-44", lg: "w-52", xl: "w-60" } as const;

export function SelectFilter({
  width = "md",
  className,
  wrapperClassName,
  ...props
}: React.ComponentProps<typeof NativeSelect> & { width?: keyof typeof WIDTHS }) {
  return (
    <NativeSelect
      wrapperClassName={cn(WIDTHS[width], wrapperClassName)}
      className={cn("h-9 text-sm", className)}
      {...props}
    />
  );
}
