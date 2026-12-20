"use client";

import * as React from "react";

import { ButtonSpinner } from "@/components/forms/form-primitives";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ApiError } from "@/lib/api/client";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";

/** Mutation callbacks for a FormDrawer: success toasts and closes the drawer; an error keeps it open. */
export function useDrawerSave() {
  const banner = usePageBanner();
  return (onClose: () => void, ok: string) => ({
    onSuccess: () => {
      banner.showSuccess(ok);
      onClose();
    },
    onError: (err: Error) => banner.showError(err instanceof ApiError ? err.message : "Could not save."),
  });
}

/** Save is never disabled for missing input: warn, mark each missing field and focus the first. Returns true
 *  when the form may be sent. `checks` maps a field's element id to its error (undefined = fine). */
export function useRequired() {
  const banner = usePageBanner();
  const [errors, setErrors] = React.useState<Record<string, string | undefined>>({});
  const check = (checks: Record<string, string | undefined>) => {
    setErrors(checks);
    const first = Object.keys(checks).find((k) => checks[k]);
    if (!first) return true;
    banner.showWarning("Fill in the required fields.");
    document.getElementById(first)?.focus();
    return false;
  };
  return { errors, check };
}

/** The shared right drawer for add/edit forms on setup screens (Sales Structure, Administration). `wide`: a larger
 *  drawer on the page background, for forms laid out like a record page (section cards and a summary rail). */
export function FormDrawer({
  title,
  description,
  onClose,
  onSubmit,
  pending,
  submitLabel = "Save",
  wide = false,
  footerStart,
  children,
}: {
  title: string;
  description?: string;
  onClose: () => void;
  onSubmit: () => void;
  pending: boolean;
  submitLabel?: string;
  wide?: boolean;
  /** At the footer's left, e.g. a Remove button. */
  footerStart?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Sheet open onOpenChange={(o) => (o ? undefined : onClose())}>
      <SheetContent className={wide ? "sm:w-[92%] lg:w-[min(960px,75%)]" : "lg:w-[40%]"}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit();
          }}
          className="flex min-h-0 flex-1 flex-col"
        >
          <SheetHeader>
            <SheetTitle>{title}</SheetTitle>
            {description ? <SheetDescription>{description}</SheetDescription> : null}
          </SheetHeader>
          <div className={cn("flex-1 overflow-y-auto px-6 py-4", wide ? "border-t border-line bg-canvas" : "space-y-6")}>{children}</div>
          <SheetFooter>
            {footerStart ? <div className="mr-auto">{footerStart}</div> : null}
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? <ButtonSpinner /> : null}{submitLabel}
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
