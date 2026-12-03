"use client";

import * as React from "react";

import { ButtonSpinner, Field } from "@/components/forms/form-primitives";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { ApiError } from "@/lib/api/client";
import { lookupsOf, useConfig } from "@/lib/api/config";
import { useDropLine } from "@/lib/api/opportunities";
import { usePageBanner } from "@/stores/page-banner";

/** Drops one line that did not materialise (decision 2026-12-02): it stays visible but stops counting. A reason is
 *  mandatory; pressing Drop without one marks the field instead of being disabled. */
export function DropLineDialog({
  oppId,
  lineId,
  lineLabel,
  onClose,
}: {
  oppId: string;
  lineId: string | null;
  lineLabel: string;
  onClose: () => void;
}) {
  const cfg = useConfig().data;
  const banner = usePageBanner();
  const drop = useDropLine();
  const [reason, setReason] = React.useState("");
  const [remarks, setRemarks] = React.useState("");
  const [missing, setMissing] = React.useState(false);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!lineId) return;
    if (!reason) return setMissing(true);
    drop.mutate(
      { id: oppId, lineId, reason_id: reason, remarks: remarks.trim() || null },
      {
        onSuccess: () => {
          banner.showSuccess("Line dropped.");
          onClose();
        },
        onError: (err) => banner.showError(err instanceof ApiError ? err.message : "The line could not be dropped."),
      }
    );
  };

  return (
    <Dialog open={!!lineId} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Drop this line?</DialogTitle>
            <DialogDescription>
              {lineLabel} did not materialise. It stays on the opportunity (struck through) but no longer counts in its value or reports. You can
              restore it while the opportunity is open.
            </DialogDescription>
          </DialogHeader>
          <Field label="Why did it not materialise?" htmlFor="drop-reason" required error={missing ? "Select a reason." : undefined}>
            <NativeSelect
              id="drop-reason"
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                setMissing(false);
              }}
            >
              <option value="">Select…</option>
              {lookupsOf(cfg, "LOSS_REASON").map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Remarks" htmlFor="drop-remarks">
            <Textarea id="drop-remarks" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={drop.isPending}>
              Cancel
            </Button>
            <Button type="submit" variant="destructive" disabled={drop.isPending}>
              {drop.isPending ? <ButtonSpinner /> : null}
              Drop line
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
