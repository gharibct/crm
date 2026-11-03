"use client";

import * as React from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// The one wrapper for actions a lifecycle state or permission rules out (CLAUDE.md:
// disable, don't hide, and show why). With a `reason` the button is disabled and the
// reason shows on hover; the wrapper is focusable and describes itself, so keyboard
// and screen-reader users get the reason too (a disabled <button> receives neither
// focus nor pointer events).

export function GatedButton({
  reason,
  className,
  children,
  ...props
}: React.ComponentProps<typeof Button> & { reason?: string | null }) {
  const id = React.useId();
  if (!reason) {
    return (
      <Button className={className} {...props}>
        {children}
      </Button>
    );
  }
  return (
    <span tabIndex={0} title={reason} aria-describedby={id} className="inline-flex rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
      <Button {...props} className={cn(className)} disabled aria-disabled>
        {children}
      </Button>
      <span id={id} className="sr-only">
        Unavailable: {reason}
      </span>
    </span>
  );
}
