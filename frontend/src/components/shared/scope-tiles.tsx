"use client";

import { cn } from "@/lib/utils";

// Scope tiles over a list (UX blue-glass redesign, accounts.html): KPI tiles in one tinted card; each tile is a
// filter, the selected one raised. Shared by Accounts and Contacts; each page owns its tiles' filters and counts.

export type ScopeTile<K extends string> = {
  key: K;
  label: string;
  sub: string;
  /** undefined while loading. */
  count: number | undefined;
  /** Draws a non-zero count in the warning colour (e.g. Need attention, No decision maker). */
  warn?: boolean;
};

const COLUMNS = { 4: "xl:grid-cols-4", 5: "xl:grid-cols-5" } as const;

export function ScopeTiles<K extends string>({
  label,
  tiles,
  value,
  onChange,
}: {
  label: string;
  tiles: ScopeTile<K>[];
  value: K | "";
  onChange: (key: K) => void;
}) {
  const loading = tiles.some((t) => t.count === undefined);
  return (
    <section
      aria-label={label}
      aria-busy={loading || undefined}
      className={cn(
        "grid grid-cols-2 gap-1 rounded-card border border-glass-line bg-tint p-2 shadow-card sm:grid-cols-3",
        COLUMNS[tiles.length as keyof typeof COLUMNS],
      )}
    >
      {tiles.map((t) => {
        const on = value === t.key;
        return (
          <button
            key={t.key}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(t.key)}
            className={cn("flex min-w-0 flex-col gap-1 rounded-tile p-4 text-left transition-colors", on ? "bg-surface shadow-soft" : "hover:bg-brand-wash")}
          >
            <span className="text-xs whitespace-nowrap text-ink-muted">{t.label}</span>
            <span className={cn("text-3xl leading-[1.05] font-normal tracking-[-.03em] tabular-nums", t.warn && t.count ? "text-warning" : "text-ink")}>
              {t.count ?? "…"}
            </span>
            <span className="truncate text-xs text-ink-muted" title={t.sub}>
              {t.sub}
            </span>
          </button>
        );
      })}
    </section>
  );
}
