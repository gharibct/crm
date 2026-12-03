"use client";

import * as React from "react";
import { Search, SlidersHorizontal, X } from "lucide-react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { NativeSelect } from "@/components/ui/native-select";
import { FILTER_ALL } from "@/hooks/use-url-filter";
import { cn } from "@/lib/utils";

// The list-screen filter row (UX blue-glass redesign `.filters`): one row of pill controls under the page
// header, transparent on the canvas and glass once it sticks under the app header. Keep 3-4 primary filters
// in `children`; put the rest in `more` (a popover behind "More filters", badge = how many of them are set)
// and pass `chips` so every active filter, visible or hidden, can be removed in one click. Reset (ghost)
// shows while any filter is set; `actions` sit at the right end (e.g. Export).

export type FilterChip = {
  // Stable key (usually the filter's query parameter).
  key: string;
  // "Field: value", e.g. "Team: India Enterprise".
  label: string;
  // Omit for a condition that is always shown and has nothing to remove (e.g. "Lifecycle: All").
  onRemove?: () => void;
};

// UX DESIGN.md (2026-11-23): every control is 40px high. At <=1480px More filters and Export shrink to round icon buttons so the bar keeps
// one row down to 1280; the label stays for screen readers and the More filters count moves to the corner.
export const ICON_BELOW_1480 = "max-[1480px]:w-10 max-[1480px]:justify-center max-[1480px]:px-0";
export const LABEL_BELOW_1480 = "max-[1480px]:sr-only";
export const BADGE_BELOW_1480 = "max-[1480px]:absolute max-[1480px]:-top-1 max-[1480px]:-right-1";

/** Sticks under the app header; true once it has scrolled there (drives the glass background). */
function useStuck() {
  const sentinel = React.useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = React.useState(false);
  React.useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setStuck(!e.isIntersecting), { rootMargin: `-${(window.matchMedia("(min-width: 768px)").matches ? 0 : 56) + 1}px 0px 0px 0px` });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return { sentinel, stuck };
}

export function FilterToolbar({
  children,
  onReset,
  active = false,
  more,
  moreCount,
  chips,
  chipsAside,
  actions,
  className,
}: {
  children: React.ReactNode;
  onReset?: () => void;
  // Shows Reset (true when any filter differs from its default).
  active?: boolean;
  // Secondary filters, shown in the More filters popover; wrap each in <MoreFilterField>.
  more?: React.ReactNode;
  // How many of the More filters are set (badge on the button).
  moreCount?: number;
  /** @deprecated the panel is a popover now; kept so callers compile. */
  defaultMoreOpen?: boolean;
  // Active filters as removable chips under the row ("Showing: ...").
  chips?: FilterChip[];
  // Shown at the right end of the "Showing:" line (e.g. a view switch).
  chipsAside?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}) {
  const { sentinel, stuck } = useStuck();
  return (
    <>
      <div ref={sentinel} aria-hidden className="h-px" />
      <div
        role="toolbar"
        aria-label="Filters"
        className={cn(
          "sticky top-14 md:top-0 z-20 -mx-4 mb-4 flex flex-col gap-2.5 border-b px-4 py-2.5 transition-colors sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8",
          stuck ? "border-line bg-glass-bar backdrop-blur-[var(--blur-bar)]" : "border-transparent",
          className,
        )}
      >
        <div className="flex flex-wrap items-center gap-2">
          {children}
          {more ? (
            <Popover>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className={cn(
                    "relative inline-flex h-10 items-center gap-2 rounded-pill border border-field-border bg-surface px-3.5 text-sm font-medium text-ink-body shadow-card hover:border-table-header-border hover:text-ink aria-expanded:border-table-header-border",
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
              <PopoverContent align="start" className="w-[min(92vw,460px)] p-3.5">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">{more}</div>
              </PopoverContent>
            </Popover>
          ) : null}
          {onReset && active ? (
            <button
              type="button"
              onClick={onReset}
              className="h-10 rounded-pill px-3.5 text-sm font-medium text-ink-muted hover:bg-brand-wash hover:text-ink"
            >
              Reset
            </button>
          ) : null}
          {actions ? (
            <>
              <span className="flex-1" />
              <div className="flex items-center gap-2">{actions}</div>
            </>
          ) : null}
        </div>

        {(chips && chips.length > 0) || chipsAside ? (
          <div className="flex flex-wrap items-center gap-2">
            {chips?.length ? <span className="text-xs text-ink-muted">Showing:</span> : null}
            {chips?.map((c) => (
              <span
                key={c.key}
                className="inline-flex h-7 items-center gap-1.5 rounded-pill bg-brand pr-1.5 pl-2.5 text-xs text-white"
              >
                {c.label}
                {c.onRemove ? (
                  <button
                    type="button"
                    onClick={c.onRemove}
                    aria-label={`Remove filter ${c.label}`}
                    className="grid size-[18px] place-items-center rounded-full bg-on-dark-soft hover:bg-white/30"
                  >
                    <X className="size-3" aria-hidden />
                  </button>
                ) : null}
              </span>
            ))}
            {chipsAside ? <div className="ml-auto flex-none">{chipsAside}</div> : null}
          </div>
        ) : null}
      </div>
    </>
  );
}

// A labelled slot in the "More filters" popover.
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
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      <label htmlFor={htmlFor} className="text-sm font-medium text-ink-muted">
        {label}
      </label>
      {children}
    </div>
  );
}

/** Pill search field on the canvas: 260px, giving up width down to 180px before the filter row wraps (UX DESIGN.md). */
export function SearchFilter({ className, ...props }: React.ComponentProps<"input">) {
  return (
    <label
      className={cn(
        "relative flex h-10 max-w-65 min-w-45 flex-[1_1_11.25rem] items-center rounded-pill border border-surface bg-glass shadow-card focus-within:border-field-focus",
        className,
      )}
    >
      <Search className="pointer-events-none absolute left-3.5 size-4 text-ink-muted" aria-hidden />
      <input
        type="search"
        {...props}
        className="h-full w-full rounded-pill bg-transparent pr-3.5 pl-9 text-sm text-ink outline-none placeholder:text-field-placeholder"
      />
    </label>
  );
}

// Width presets keep combos aligned across screens ("[All]" placeholder text,
// e.g. "Role [All]", is the convention for the empty option).
const WIDTHS = { sm: "w-36", md: "w-44", lg: "w-52", xl: "w-60" } as const;

/** The pill look of a toolbar select, for other controls that sit beside it (e.g. the people picker). */
export const pillFilterClass = (set: boolean) =>
  cn("h-10 rounded-pill pl-3.5 text-sm font-medium shadow-card", set ? "border-forecast-commit bg-surface" : "border-surface bg-glass");

/** Pill select on the canvas; outlined in blue while a value is chosen (the redesign's `.select.set`). */
export function SelectFilter({
  width = "md",
  className,
  wrapperClassName,
  ...props
}: React.ComponentProps<typeof NativeSelect> & { width?: keyof typeof WIDTHS }) {
  const set = Boolean(props.value);
  return (
    <NativeSelect
      wrapperClassName={cn(WIDTHS[width], wrapperClassName)}
      className={cn(
        pillFilterClass(set),
        className,
      )}
      {...props}
    />
  );
}

/** Two or three mutually exclusive options as a pill segment (e.g. Everyone / My opportunities). */
export function SegmentFilter<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: { value: T; label: string; disabled?: boolean }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex h-10 gap-0.5 rounded-pill bg-glass p-[3px] shadow-card">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={o.disabled}
            onClick={() => onChange(o.value)}
            className={cn(
              "rounded-pill px-3.5 text-sm whitespace-nowrap transition-colors disabled:opacity-50",
              on ? "bg-brand font-medium text-white" : "text-ink-body hover:text-ink",
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** A "Showing:" chip for a filter that is always shown, "All" included (list pages with launch defaults, e.g.
 *  Accounts and Contacts). "All" has no remove button; removing a value sets it back to All. */
export function alwaysShownChip(filter: Record<string, string>, key: string, label: string, onChange: (patch: Record<string, string>) => void): FilterChip {
  const v = filter[key] || FILTER_ALL;
  return { key, label: `${label}: ${v === FILTER_ALL ? "All" : v}`, onRemove: v === FILTER_ALL ? undefined : () => onChange({ [key]: FILTER_ALL }) };
}
