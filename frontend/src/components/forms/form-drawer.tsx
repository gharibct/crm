"use client";

import * as React from "react";

import { ButtonSpinner } from "@/components/forms/form-primitives";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ApiError } from "@/lib/api/client";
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

/** The shared right drawer for add/edit forms on setup screens (Sales Structure, Administration). */
export function FormDrawer({
  title,
  description,
  onClose,
  onSubmit,
  pending,
  children,
}: {
  title: string;
  description?: string;
  onClose: () => void;
  onSubmit: () => void;
  pending: boolean;
  children: React.ReactNode;
}) {
  return (
    <Sheet open onOpenChange={(o) => (o ? undefined : onClose())}>
      <SheetContent className="lg:w-[40%]">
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
          <div className="flex-1 space-y-6 overflow-y-auto px-6 py-4">{children}</div>
          <SheetFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? <ButtonSpinner /> : null}Save
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
