"use client";

import { cn } from "@/lib/utils";

/** A compact switch (design-ideas/analysis-01.png, user decision 2026-12-11): a soft track, the chosen option raised
 *  in white. Used for "Show" and "Summary by" on Sales Insights so both read the same. */
export function SoftSwitch<T extends string>({
  label,
  options,
  value,
  onChange,
  className,
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={cn("flex flex-wrap gap-1 rounded-control bg-line-soft p-1", className)}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.value)}
            className={cn(
              "h-8 rounded-md px-3.5 text-sm font-semibold whitespace-nowrap transition-colors",
              on ? "bg-surface text-ink shadow-soft" : "text-ink-muted hover:text-ink",
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
