import * as React from "react"
import { ChevronDown } from "lucide-react"

import { cn } from "@/lib/utils"

function NativeSelect({
  className,
  wrapperClassName,
  chevronClassName,
  children,
  ...props
}: React.ComponentProps<"select"> & {
  wrapperClassName?: string
  chevronClassName?: string
}) {
  return (
    <div className={cn("relative w-full", wrapperClassName)}>
      <select
        data-slot="native-select"
        className={cn(
          "h-10 w-full appearance-none rounded-control border border-field-border bg-field-bg text-field-fg hover:border-field-hover-border hover:bg-field-hover-bg pr-9 pl-3 text-base transition-colors outline-none focus-visible:border-field-focus focus-visible:bg-surface focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:border-field-disabled-border disabled:bg-field-disabled-bg disabled:text-field-disabled-fg disabled:[-webkit-text-fill-color:var(--color-field-disabled-fg)] disabled:opacity-70 md:text-sm",
          className
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronDown
        className={cn(
          "pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-field-icon",
          chevronClassName
        )}
      />
    </div>
  )
}

export { NativeSelect }
