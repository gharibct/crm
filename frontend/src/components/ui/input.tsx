import * as React from "react"

import { DateField } from "@/components/forms/date-field"
import { cn } from "@/lib/utils"

// Date fields accept only years MIN_YEAR..MAX_YEAR. The native control lets a
// user type 0200 or a 5-digit year, so an out-of-range value is blanked when the
// field loses focus (via the native setter + an input event, so controlled
// React state clears too).
const MIN_YEAR = 2000
const MAX_YEAR = 2100

function isYearOutOfRange(value: string): boolean {
  const year = Number(value.split("-")[0])
  return !Number.isFinite(year) || year < MIN_YEAR || year > MAX_YEAR
}

function Input({ className, type, onBlur, min, max, ...props }: React.ComponentProps<"input">) {
  const isDate = type === "date"
  // Redesign: every date field is the calendar-popover DateField (value stays an ISO string).
  if (isDate) {
    const { value, onChange, ...rest } = props
    // defaultValue (uncontrolled) is not supported by the popover field; all date fields here are controlled.
    delete (rest as { defaultValue?: unknown }).defaultValue
    return (
      <DateField
        {...rest}
        value={typeof value === "string" ? value : ""}
        onChange={onChange}
        min={min ?? `${MIN_YEAR}-01-01`}
        max={max ?? `${MAX_YEAR}-12-31`}
        className={className}
      />
    )
  }
  const handleBlur = (event: React.FocusEvent<HTMLInputElement>) => {
    onBlur?.(event)
    const input = event.currentTarget
    if (isDate && input.value && isYearOutOfRange(input.value)) {
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set
      setValue?.call(input, "")
      input.dispatchEvent(new Event("input", { bubbles: true }))
    }
  }
  return (
    <input
      type={type}
      min={min ?? (isDate ? `${MIN_YEAR}-01-01` : undefined)}
      max={max ?? (isDate ? `${MAX_YEAR}-12-31` : undefined)}
      onBlur={handleBlur}
      data-slot="input"
      className={cn(
        "h-10 w-full min-w-0 rounded-control border border-field-border bg-field-bg text-field-fg hover:border-field-hover-border hover:bg-field-hover-bg px-2.5 py-1 text-base transition-colors outline-none file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-field-placeholder focus-visible:border-field-focus focus-visible:bg-surface focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:border-field-disabled-border disabled:bg-field-disabled-bg disabled:text-field-disabled-fg disabled:[-webkit-text-fill-color:var(--color-field-disabled-fg)] disabled:opacity-70 read-only:border-field-disabled-border read-only:bg-field-disabled-bg read-only:text-field-disabled-fg read-only:[-webkit-text-fill-color:var(--color-field-disabled-fg)] read-only:hover:border-field-disabled-border read-only:hover:bg-field-disabled-bg aria-invalid:border-field-invalid aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:aria-invalid:border-field-invalid/50 dark:aria-invalid:ring-destructive/40",
        className
      )}
      {...props}
    />
  )
}

export { Input }
