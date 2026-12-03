"use client";

import * as React from "react";
import { Ban, RotateCcw } from "lucide-react";

import { ButtonSpinner, Field } from "@/components/forms/form-primitives";
import { GatedButton } from "@/components/forms/gated-button";
import { StickyActionBar } from "@/components/forms/sticky-action-bar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useChangeContactStatus, type Contact } from "@/lib/api/accounts";
import { ApiError } from "@/lib/api/client";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";

// Bottom action bar of the read-only contact record (decision 2026-11-24, as the account record's bar): Mark
// inactive when the person leaves, or Reactivate, with an optional reason kept in the history. The left side tells
// the contact's status apart from its account's. Who may act follows the account (`can_edit`); the API enforces it.

export function ContactStatusBar({ contact: c }: { contact: Contact }) {
  const banner = usePageBanner();
  const change = useChangeContactStatus();
  const [open, setOpen] = React.useState(false);
  const [remarks, setRemarks] = React.useState("");
  const active = c.status === "Active";
  const next = active ? "Inactive" : "Active";
  const reason = c.can_edit ? null : "Only the account's owner, their manager or sales leadership can change its contacts";

  return (
    <>
      <StickyActionBar
        secondary={
          <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-sm">
            <span aria-hidden className={cn("size-2 flex-none rounded-full", active ? "bg-success" : "bg-table-header-border")} />
            <b className="font-semibold text-ink">Contact {c.status}</b>
            <span className="text-ink-muted">
              {active ? "Offered in new activities and opportunities" : "Not offered in new transactions; the history stays"} · Account {c.account_status ?? "—"}
              {c.account_status && c.account_status !== "Approved" ? " (not usable until Approved)" : ""}
            </span>
          </span>
        }
      >
        <GatedButton type="button" variant="outline" reason={reason} disabled={change.isPending} onClick={() => setOpen(true)}>
          {active ? <Ban className="size-4" /> : <RotateCcw className="size-4" />}
          {active ? "Mark inactive" : "Reactivate"}
        </GatedButton>
      </StickyActionBar>

      <Dialog open={open} onOpenChange={(o) => (o ? undefined : setOpen(false))}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{active ? "Mark contact inactive" : "Reactivate contact"}</DialogTitle>
            <DialogDescription>
              {active
                ? `${c.full_name} won't be offered in new activities or opportunities (e.g. they left ${c.account_name}). Their history stays; they can be reactivated later.`
                : `${c.full_name} becomes Active again and can be named on new activities and opportunities.`}
            </DialogDescription>
          </DialogHeader>
          <Field label="Reason" htmlFor="ct-status-remarks">
            <Textarea
              id="ct-status-remarks"
              value={remarks}
              placeholder={active ? "Optional, e.g. Left the company" : "Optional"}
              onChange={(e) => setRemarks(e.target.value)}
            />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button
              type="button"
              disabled={change.isPending}
              onClick={() =>
                change.mutate(
                  { id: c.id, status: next, remarks: remarks.trim() || null },
                  {
                    onSuccess: () => {
                      setOpen(false);
                      setRemarks("");
                      banner.showSuccess(active ? `${c.full_name} is now Inactive.` : `${c.full_name} is Active again.`);
                    },
                    onError: (err) => banner.showError(err instanceof ApiError ? err.message : "Could not change the contact status."),
                  },
                )
              }
            >
              {change.isPending ? <ButtonSpinner /> : null}
              {active ? "Mark inactive" : "Reactivate"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
