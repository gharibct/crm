"use client";

import * as React from "react";

import { cn } from "@/lib/utils";

/** `count` alone shows one brand bubble. With `inactiveCount` too, `count` is the active number: a green bubble for
 *  the active items and a grey one for the inactive ones. */
/** `group` (optional): items are listed in the given order; a small heading is shown where the group changes. */
export type ListDetailItem = { id: string; label: string; meta?: string; count?: number; inactiveCount?: number; group?: string };

/** List + detail layout for setup screens (Sales Classifications, Administration): the items on the left with
 *  a one-line meta and a count, the chosen item's detail on the right. On narrow screens the list becomes a
 *  horizontal strip above the detail. Designed by dev (docs/UI_REDESIGN.md). */
const BUBBLE = "inline-grid h-6 min-w-6 place-items-center rounded-full px-1.5 text-2xs font-semibold tabular-nums";

export function ListDetail({
  label,
  items,
  selectedId,
  onSelect,
  children,
}: {
  label: string;
  items: ListDetailItem[];
  selectedId: string;
  onSelect: (id: string) => void;
  children: React.ReactNode;
}) {
  return (
    <div className="grid gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
      <nav aria-label={label} className="flex gap-1.5 overflow-x-auto lg:flex-col lg:overflow-visible">
        {items.map((item, i) => {
          const on = item.id === selectedId;
          const heading = item.group && item.group !== items[i - 1]?.group ? item.group : null;
          return (
            <React.Fragment key={item.id}>
            {heading ? <span className="hidden px-1 pt-1 text-xs font-semibold tracking-wide text-ink-muted uppercase lg:block">{heading}</span> : null}
            <button
              type="button"
              aria-current={on ? "true" : undefined}
              onClick={() => onSelect(item.id)}
              className={cn(
                "flex min-w-48 shrink-0 items-center gap-3 rounded-control border px-3.5 py-2.5 text-left transition-colors lg:min-w-0",
                on ? "border-brand bg-brand text-white" : "border-glass-line bg-glass-card text-ink hover:bg-brand-wash",
              )}
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">{item.label}</span>
                {item.meta ? (
                  <span className={cn("block truncate text-xs", on ? "text-white/80" : "text-ink-muted")}>{item.meta}</span>
                ) : null}
              </span>
              {item.count !== undefined && item.inactiveCount !== undefined ? (
                <span className="flex flex-none items-center gap-1">
                  <span title={`${item.count} active`} aria-label={`${item.count} active`} className={cn(BUBBLE, "bg-count-active text-white")}>
                    {item.count}
                  </span>
                  <span
                    title={`${item.inactiveCount} inactive`}
                    aria-label={`${item.inactiveCount} inactive`}
                    className={cn(BUBBLE, "bg-count-inactive text-white")}
                  >
                    {item.inactiveCount}
                  </span>
                </span>
              ) : item.count !== undefined ? (
                <span className={cn(BUBBLE, on ? "bg-white/20 text-white" : "bg-brand-soft text-brand")}>{item.count}</span>
              ) : null}
            </button>
            </React.Fragment>
          );
        })}
      </nav>
      {children}
    </div>
  );
}
