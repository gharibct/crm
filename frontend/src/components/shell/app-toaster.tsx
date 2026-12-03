"use client";

import { Toaster } from "sonner";

import { PROMINENT_CENTER_TOAST } from "@/lib/app-config";

// Redesign toast: white glass, top-centre, an icon coloured by kind (ok green, warn red, info blue).
// With the flag off, toasts fall back to compact solid-colour toasts. Colours are theme tokens only.
const glass =
  "!gap-3 !rounded-card !border !border-glass-line !bg-glass-card !px-5 !py-4 !text-sm !font-medium !text-ink !shadow-pop backdrop-blur-[var(--blur-card)]";
const solid =
  "!gap-3 !rounded-xl !border-0 !px-4 !py-3 !text-sm !font-medium !text-white !shadow-pop";

export function AppToaster() {
  const prominent = PROMINENT_CENTER_TOAST;
  return (
    <Toaster
      position={prominent ? "top-center" : "bottom-right"}
      duration={3000}
      style={{ "--width": prominent ? "520px" : "380px" } as React.CSSProperties}
      toastOptions={{
        classNames: prominent
          ? {
              toast: glass,
              title: "!text-sm !font-semibold",
              success: "[&_[data-icon]]:!text-success-strong",
              error: "[&_[data-icon]]:!text-danger",
              warning: "[&_[data-icon]]:!text-danger",
              info: "[&_[data-icon]]:!text-link",
            }
          : {
              toast: solid,
              title: "!text-sm !font-semibold",
              success: "!bg-success",
              error: "!bg-danger",
              warning: "!bg-warning",
              info: "!bg-ink",
            },
      }}
    />
  );
}
