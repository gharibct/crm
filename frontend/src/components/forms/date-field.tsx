"use client";

import * as React from "react";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { formatDayMonYear, isoDaysFromToday, nextMondayIso } from "@/lib/format-date";
import { fiscalQuarterEndIso } from "@/lib/fiscal";
import { cn } from "@/lib/utils";

// Redesign date picker: a field button that opens a calendar popover (replaces the browser's picker).
// `ui/input.tsx` renders this for every `type="date"`, so existing forms get it with no change; the
// value stays an ISO "YYYY-MM-DD" string. Shortcuts: close dates offer the ends of this and next fiscal
// quarter, other dates offer Tomorrow and Next week. Keyboard: arrows move the day, PageUp/PageDown
// change month, Enter picks, Esc closes.

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

const pad = (n: number) => String(n).padStart(2, "0");
const toIso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;
function parse(iso: string): { y: number; m: number; d: number } | null {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return y && m && d ? { y, m: m - 1, d } : null;
}
function addDays(iso: string, n: number): string {
  const p = parse(iso)!;
  const dt = new Date(p.y, p.m, p.d + n);
  return toIso(dt.getFullYear(), dt.getMonth(), dt.getDate());
}

type DateFieldProps = Omit<React.ComponentProps<"input">, "type" | "value" | "onChange"> & {
  value?: string;
  onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void;
};

export function DateField({ value = "", onChange, min, max, disabled, className, id, ...rest }: DateFieldProps) {
  const [open, setOpen] = React.useState(false);
  const today = isoDaysFromToday(0);
  const selected = parse(value);
  const [focusIso, setFocusIso] = React.useState(value || today);
  const gridRef = React.useRef<HTMLDivElement>(null);

  const isClose = /close/i.test(id ?? "");
  const shortcuts = isClose
    ? [
        { label: "End of this quarter", iso: fiscalQuarterEndIso(new Date(), 0) },
        { label: "End of next quarter", iso: fiscalQuarterEndIso(new Date(), 1) },
      ]
    : [
        { label: "Tomorrow", iso: isoDaysFromToday(1) },
        { label: "Next week", iso: nextMondayIso() },
      ];

  const inRange = (iso: string) => (!min || iso >= String(min)) && (!max || iso <= String(max));

  const pick = (iso: string) => {
    if (!inRange(iso)) return;
    // Callers read `e.target.value`; there is no real input event here.
    onChange?.({ target: { value: iso }, currentTarget: { value: iso } } as unknown as React.ChangeEvent<HTMLInputElement>);
    setOpen(false);
  };

  const view = parse(focusIso) ?? parse(today)!;
  const lead = (new Date(view.y, view.m, 1).getDay() + 6) % 7; // Monday first
  const days = new Date(view.y, view.m + 1, 0).getDate();
  const cells: (string | null)[] = [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length: days }, (_, i) => toIso(view.y, view.m, i + 1)),
  ];

  // Opening resets to the selected day (in the handler below); moving the focus day moves DOM focus with it.
  React.useEffect(() => {
    if (!open) return;
    const id = requestAnimationFrame(() => gridRef.current?.querySelector<HTMLButtonElement>("[data-active='true']")?.focus());
    return () => cancelAnimationFrame(id);
  }, [focusIso, open]);

  const onKey = (e: React.KeyboardEvent) => {
    const step: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    if (e.key in step) {
      e.preventDefault();
      setFocusIso(addDays(focusIso, step[e.key]));
    } else if (e.key === "PageUp" || e.key === "PageDown") {
      e.preventDefault();
      const p = parse(focusIso)!;
      const dt = new Date(p.y, p.m + (e.key === "PageUp" ? -1 : 1), 1);
      const last = new Date(dt.getFullYear(), dt.getMonth() + 1, 0).getDate();
      setFocusIso(toIso(dt.getFullYear(), dt.getMonth(), Math.min(p.d, last)));
    }
  };

  const shiftMonth = (n: number) => {
    const dt = new Date(view.y, view.m + n, 1);
    setFocusIso(toIso(dt.getFullYear(), dt.getMonth(), 1));
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setFocusIso(value || today);
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          id={id}
          disabled={disabled}
          aria-label={rest["aria-label"]}
          data-invalid={rest["aria-invalid"] ? "true" : undefined}
          data-slot="input"
          className={cn(
            "flex h-10 w-full min-w-0 items-center justify-between gap-2 rounded-control border border-field-border bg-field-bg px-3 text-left text-sm text-field-fg transition-colors outline-none hover:border-field-hover-border hover:bg-field-hover-bg focus-visible:border-field-focus focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:border-field-disabled-border disabled:bg-field-disabled-bg disabled:text-field-disabled-fg data-[invalid=true]:border-field-invalid",
            className,
          )}
        >
          <span className={cn("truncate", !value && "text-field-placeholder")}>
            {value ? formatDayMonYear(value) : "Select date"}
          </span>
          <CalendarDays className="size-4 shrink-0 text-field-icon" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="w-72 rounded-card border-glass-line bg-glass-card p-3 shadow-pop backdrop-blur-[var(--blur-card)]"
        onKeyDown={onKey}
      >
        <div className="mb-2 flex items-center justify-between">
          <button type="button" aria-label="Previous month" onClick={() => shiftMonth(-1)} className="rounded-md p-1.5 hover:bg-brand-wash">
            <ChevronLeft className="size-4" />
          </button>
          <span className="text-sm font-semibold text-ink">
            {MONTH_NAMES[view.m]} {view.y}
          </span>
          <button type="button" aria-label="Next month" onClick={() => shiftMonth(1)} className="rounded-md p-1.5 hover:bg-brand-wash">
            <ChevronRight className="size-4" />
          </button>
        </div>
        <div className="grid grid-cols-7 text-center text-2xs font-semibold text-ink-muted">
          {WEEKDAYS.map((w) => (
            <span key={w} className="py-1">
              {w}
            </span>
          ))}
        </div>
        <div ref={gridRef} role="grid" className="grid grid-cols-7 gap-0.5">
          {cells.map((iso, i) =>
            iso ? (
              <button
                key={iso}
                type="button"
                data-active={iso === focusIso}
                tabIndex={iso === focusIso ? 0 : -1}
                disabled={!inRange(iso)}
                onClick={() => pick(iso)}
                className={cn(
                  "h-8 rounded-md text-sm tabular-nums outline-none hover:bg-brand-wash focus-visible:ring-2 focus-visible:ring-ring disabled:text-field-disabled-fg disabled:hover:bg-transparent",
                  iso === today && "font-bold text-link",
                  selected && iso === toIso(selected.y, selected.m, selected.d) && "bg-brand text-white hover:bg-brand-hover",
                )}
              >
                {Number(iso.slice(8))}
              </button>
            ) : (
              <span key={`blank-${i}`} />
            ),
          )}
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5 border-t border-line-soft pt-3">
          {shortcuts.map((s) => (
            <button
              key={s.label}
              type="button"
              disabled={!inRange(s.iso)}
              onClick={() => pick(s.iso)}
              className="rounded-full border border-chip-border bg-chip-bg px-2.5 py-1 text-xs font-medium text-chip-fg hover:bg-chip-hover-bg disabled:opacity-50"
            >
              {s.label}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
