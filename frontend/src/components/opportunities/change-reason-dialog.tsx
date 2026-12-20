"use client";

import * as React from "react";
import { ArrowRight } from "lucide-react";

import { Field } from "@/components/forms/form-primitives";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { usePageBanner } from "@/stores/page-banner";

// Confirmation popup for a change of the expected close date or of a saved line's value (decision 2026-12-18,
// docs/REQUIREMENTS.md "Change history"): shows what changes and captures why. The API refuses such a change from a
// screen without the reason (422 CHANGE_REASON_REQUIRED); the date and the user are recorded by the server.

export type ChangeSummary = { label: string; from: string; to: string };

export const REASON_MAX = 500;

/** Mount it only while confirming (a fresh reason box each time). `onConfirm` gets the trimmed reason. */
export function ChangeReasonDialog({
  changes,
  onConfirm,
  onCancel,
}: {
  changes: ChangeSummary[];
  onConfirm: (reason: string) => void;
  onCancel: () => void;
}) {
  const banner = usePageBanner();
  const [reason, setReason] = React.useState("");
  const [invalid, setInvalid] = React.useState(false);
  const confirm = () => {
    // Never disabled for a missing reason: the warning and the marked field say what is missing.
    if (!reason.trim()) {
      setInvalid(true);
      banner.showWarning("Please give the reason for the change.");
      return;
    }
    onConfirm(reason.trim());
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Confirm the change</DialogTitle>
          <DialogDescription asChild>
            <div>The change is recorded in the Timeline with the date, who made it and the reason.</div>
          </DialogDescription>
        </DialogHeader>
        <ul className="space-y-1.5 rounded-control border border-line bg-tint px-3 py-2.5 text-sm">
          {changes.map((c) => (
            <li key={c.label} className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="font-semibold text-ink">{c.label}</span>
              <span className="text-ink-muted tabular-nums">{c.from}</span>
              <ArrowRight aria-hidden className="size-3 text-ink-muted" />
              <span className="font-medium text-ink tabular-nums">{c.to}</span>
            </li>
          ))}
        </ul>
        <Field label="Reason for the change" htmlFor="change-reason" required error={invalid && !reason.trim() ? "Enter the reason." : undefined}>
          <Textarea
            id="change-reason"
            autoFocus
            maxLength={REASON_MAX}
            aria-invalid={invalid && !reason.trim() ? true : undefined}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Customer moved the go-live to Q2"
          />
        </Field>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="button" onClick={confirm}>
            Confirm change
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
