"use client";

import * as React from "react";
import { Search } from "lucide-react";

import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { cn } from "@/lib/utils";

// The list-screen filter row (ProjectGovernance Users pattern): search and combos
// on ONE line with fixed widths, wrapping only on narrow screens, and a Reset
// link at the end while any filter is set. Use it on every register screen
// instead of a grid of equal cells.

export function FilterToolbar({
  children,
  onReset,
  active = false,
  className,
}: {
  children: React.ReactNode;
  onReset?: () => void;
  // Shows the Reset link (true when any filter differs from its default).
  active?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("mb-4 flex flex-wrap items-center gap-3", className)}>
      {children}
      {onReset && active ? (
        <button type="button" onClick={onReset} className="ml-auto text-sm font-semibold text-link hover:underline">
          Reset
        </button>
      ) : null}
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
