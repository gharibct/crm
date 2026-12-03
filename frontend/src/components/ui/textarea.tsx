import * as React from "react"

import { cn } from "@/lib/utils"

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "min-h-24 w-full rounded-lg border border-field-border bg-field-bg text-field-fg hover:border-field-hover-border hover:bg-field-hover-bg px-3 py-2.5 text-base transition-colors outline-none placeholder:text-field-placeholder focus-visible:border-field-focus focus-visible:bg-surface focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:border-field-disabled-border disabled:bg-field-disabled-bg disabled:text-field-disabled-fg disabled:[-webkit-text-fill-color:var(--color-field-disabled-fg)] disabled:opacity-70 read-only:border-field-disabled-border read-only:bg-field-disabled-bg read-only:text-field-disabled-fg read-only:[-webkit-text-fill-color:var(--color-field-disabled-fg)] read-only:hover:border-field-disabled-border read-only:hover:bg-field-disabled-bg aria-invalid:border-field-invalid aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:aria-invalid:border-field-invalid/50 dark:aria-invalid:ring-destructive/40",
        className
      )}
      {...props}
    />
  )
}

export { Textarea }
