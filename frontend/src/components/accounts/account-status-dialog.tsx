"use client";

import * as React from "react";

import { Field } from "@/components/forms/form-primitives";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { ACCOUNT_STATUSES, useChangeAccountStatus, type Account, type AccountStatus } from "@/lib/api/accounts";
import { ApiError } from "@/lib/api/client";
import { usePageBanner } from "@/stores/page-banner";

/** Approve / inactivate / reactivate an account (assigning roles; opened from the ⋯ menu). */
export function AccountStatusDialog({ account, open, onClose }: { account: Account; open: boolean; onClose: () => void }) {
  const change = useChangeAccountStatus();
  const banner = usePageBanner();
  const [status, setStatus] = React.useState<AccountStatus>(account.account_status === "Fresh" ? "Approved" : account.account_status);
  const [remarks, setRemarks] = React.useState("");
  return (
    <Dialog open={open} onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Change Account Status</DialogTitle>
          <DialogDescription>Approval is an authorized status change. Inactivating keeps all existing records and history.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <Field label="Account Status" htmlFor="acc-status">
            <NativeSelect id="acc-status" value={status} onChange={(e) => setStatus(e.target.value as AccountStatus)}>
              {ACCOUNT_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Remarks" htmlFor="acc-status-remarks">
            <Textarea id="acc-status-remarks" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button
            disabled={change.isPending || status === account.account_status}
            onClick={() =>
              change.mutate(
                { id: account.id, status, remarks: remarks || null },
                {
                  onSuccess: () => { banner.showSuccess(`${account.name} is now ${status}.`); onClose(); },
                  onError: (err) => banner.showError(err instanceof ApiError ? err.message : "Could not change the status."),
                }
              )
            }
          >
            Save status
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
