"use client";

import * as React from "react";
import { Ban, CheckCircle2, RotateCcw, Send, Undo2 } from "lucide-react";

import { ConfirmationDialog } from "@/components/forms/confirmation-dialog";
import { ButtonSpinner, Field } from "@/components/forms/form-primitives";
import { GatedButton } from "@/components/forms/gated-button";
import { StickyActionBar } from "@/components/forms/sticky-action-bar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useApproveAccount, useChangeAccountStatus, useSendBackAccount, useSubmitAccount, type Account } from "@/lib/api/accounts";
import { ApiError } from "@/lib/api/client";
import { formatDayMonYear } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";
import { useCan } from "@/stores/session";

// Bottom action bar of the read-only account record (user decision 2026-11-24): the approval workflow.
// The creator prepares the account and sends it when done (Fresh / Sent Back -> Pending Approval); an account
// approver of its region (decision 2026-12-11: named on the region, not a role) approves it or sends it back with a
// remark. An approver who created the account approves it directly, without sending it. Buttons are disabled, with
// the reason, when the status doesn't allow them. The API enforces the same rules (services/accounts).
// Approvers also get Make inactive (Approved -> Inactive) here, or Reactivate on an Inactive account
// (user decision 2026-11-24: these replace Change status in the ⋯ menu).

type Review = "approve" | "send-back" | "inactivate" | "reactivate";

/** Why "Send for approval" is unavailable for this account (null = it can be sent). Shared with the edit page. */
export function submitReasonFor(a: Account): string | null {
  const status = a.account_status;
  if (status === "Pending Approval") return "Already sent: waiting for approval.";
  if (status !== "Fresh" && status !== "Sent Back") return `${status} accounts don't need approval.`;
  if (!a.region_id) return "Set the account's region first: its account approvers review it.";
  return a.can_edit ? null : "Only the owner, their manager or sales leadership can send this account.";
}

export function AccountApprovalBar({ account: a }: { account: Account }) {
  const banner = usePageBanner();
  const submit = useSubmitAccount();
  const approve = useApproveAccount();
  const sendBack = useSendBackAccount();
  const changeStatus = useChangeAccountStatus();
  const [confirmSubmit, setConfirmSubmit] = React.useState(false);
  const [review, setReview] = React.useState<Review | null>(null);

  const canPrepare = useCan("account.edit");
  const canReview = a.can_approve;
  const status = a.account_status;
  const pending = status === "Pending Approval";
  const preparing = status === "Fresh" || status === "Sent Back";
  const busy = submit.isPending || approve.isPending || sendBack.isPending || changeStatus.isPending;
  const inactive = status === "Inactive";
  const inactivateReason = status === "Approved" ? null : "Only an Approved account can be made inactive.";

  const submitReason = submitReasonFor(a);
  const reviewReason = pending ? null : preparing ? "Its creator hasn't sent it for approval yet." : `${status} accounts aren't waiting for approval.`;
  // The approver's own new account: approve it straight away (nothing to send back to).
  const approveReason = a.can_approve_directly ? null : reviewReason;

  const failed = (fallback: string) => (err: Error) => banner.showError(err instanceof ApiError ? err.message : fallback);

  return (
    <>
      <StickyActionBar secondary={<StatusLine account={a} />}>
        {canReview ? (
          <>
            {inactive ? (
              <Button type="button" variant="outline" disabled={busy} onClick={() => setReview("reactivate")}>
                <RotateCcw className="size-4" /> Reactivate
              </Button>
            ) : (
              <GatedButton type="button" variant="outline" reason={inactivateReason} disabled={busy} onClick={() => setReview("inactivate")}>
                <Ban className="size-4" /> Make inactive
              </GatedButton>
            )}
            <GatedButton type="button" variant="outline" reason={reviewReason} disabled={busy} onClick={() => setReview("send-back")}>
              <Undo2 className="size-4" /> Send back
            </GatedButton>
            <GatedButton type="button" reason={approveReason} disabled={busy} onClick={() => setReview("approve")}>
              <CheckCircle2 className="size-4" /> Approve
            </GatedButton>
          </>
        ) : null}
        {canPrepare && !a.can_approve_directly ? (
          <GatedButton
            type="button"
            variant={canReview ? "outline" : "default"}
            reason={submitReason}
            disabled={busy}
            onClick={() => setConfirmSubmit(true)}
          >
            {submit.isPending ? <ButtonSpinner /> : <Send className="size-4" />} Send for approval
          </GatedButton>
        ) : null}
        {!canPrepare && !canReview ? <span className="text-sm text-ink-muted">Only sales roles and the region&apos;s account approvers take part in approval.</span> : null}
      </StickyActionBar>

      <ConfirmationDialog
        open={confirmSubmit}
        onOpenChange={setConfirmSubmit}
        title="Send for approval?"
        message={`An account approver of its region will review ${a.name}. You can't edit it while it waits; if it's sent back, you can change it and send it again.`}
        confirmLabel="Send for approval"
        confirmVariant="default"
        confirmDisabled={submit.isPending}
        onConfirm={() =>
          submit.mutate(a.id, {
            onSuccess: () => {
              setConfirmSubmit(false);
              banner.showSuccess(`${a.code} sent for approval.`);
            },
            onError: failed("Could not send the account for approval."),
          })
        }
      />

      <ReviewDialog
        key={review ?? "closed"}
        mode={review}
        account={a}
        pending={approve.isPending || sendBack.isPending || changeStatus.isPending}
        onClose={() => setReview(null)}
        onSubmit={(remarks) => {
          const done = (msg: string) => () => {
            setReview(null);
            banner.showSuccess(msg);
          };
          if (review === "approve")
            approve.mutate({ id: a.id, remarks: remarks || null }, { onSuccess: done(`${a.code} approved.`), onError: failed("Could not approve the account.") });
          else if (review === "send-back")
            sendBack.mutate({ id: a.id, remarks }, { onSuccess: done(`${a.code} sent back for rework.`), onError: failed("Could not send the account back.") });
          else
            changeStatus.mutate(
              { id: a.id, status: review === "inactivate" ? "Inactive" : "Approved", remarks: remarks || null },
              {
                onSuccess: done(review === "inactivate" ? `${a.code} is now Inactive.` : `${a.code} is Approved again.`),
                onError: failed("Could not change the status."),
              },
            );
        }}
      />
    </>
  );
}

/** Left side of the bar: where the account is in the workflow, and the reviewer's remark when it was sent back. */
function StatusLine({ account: a }: { account: Account }) {
  const s = a.account_status;
  const tone = s === "Approved" ? "bg-success" : s === "Inactive" ? "bg-table-header-border" : "bg-forecast-best";
  const text =
    s === "Fresh"
      ? "Not sent for approval yet. Send it when the details are complete."
      : s === "Pending Approval"
        ? `Waiting for approval${a.submitted_at ? ` since ${formatDayMonYear(a.submitted_at)}` : ""}.`
        : s === "Sent Back"
          ? `Sent back for rework${a.review_remarks ? `: “${a.review_remarks}”` : "."}`
          : s === "Approved"
            ? "Approved: available for opportunities, activities and orders."
            : "Inactive: not available for new transactions.";
  return (
    <span className="flex min-w-0 items-center gap-2.5 text-sm">
      <span aria-hidden className={cn("size-2 flex-none rounded-full", tone)} />
      <b className="flex-none font-semibold text-ink">{s}</b>
      <span className="min-w-0 truncate text-ink-muted" title={text}>{text}</span>
    </span>
  );
}

function ReviewDialog({
  mode,
  account,
  pending,
  onClose,
  onSubmit,
}: {
  mode: Review | null;
  account: Account;
  pending: boolean;
  onClose: () => void;
  onSubmit: (remarks: string) => void;
}) {
  const [remarks, setRemarks] = React.useState("");
  const [error, setError] = React.useState<string>();
  const back = mode === "send-back";
  const copy: Record<Review, { title: string; description: string; label: string; field: string; placeholder: string }> = {
    approve: {
      title: "Approve account",
      description: `${account.name} becomes available for Opportunities, Activities and orders.`,
      label: "Approve",
      field: "Remarks",
      placeholder: "Optional",
    },
    "send-back": {
      title: "Send back for rework",
      description: `${account.name} goes back to its creator, who can change it and send it again.`,
      label: "Send back",
      field: "What needs to change",
      placeholder: "e.g. Add the billing address and the website",
    },
    inactivate: {
      title: "Make account inactive",
      description: `${account.name} can't be used for new opportunities, activities, orders or contacts, and its open opportunities can't move on. Everything recorded stays visible; it can be reactivated later.`,
      label: "Make inactive",
      field: "Reason",
      placeholder: "Optional, e.g. Company closed",
    },
    reactivate: {
      title: "Reactivate account",
      description: `${account.name} becomes Approved again and can be used for new transactions.`,
      label: "Reactivate",
      field: "Remarks",
      placeholder: "Optional",
    },
  };
  const c = copy[mode ?? "approve"];
  return (
    <Dialog open={mode !== null} onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{c.title}</DialogTitle>
          <DialogDescription>{c.description}</DialogDescription>
        </DialogHeader>
        <Field label={c.field} htmlFor="acc-review-remarks" required={back} error={error}>
          <Textarea
            id="acc-review-remarks"
            value={remarks}
            placeholder={c.placeholder}
            onChange={(e) => {
              setRemarks(e.target.value);
              if (e.target.value.trim()) setError(undefined);
            }}
          />
        </Field>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button
            type="button"
            disabled={pending}
            onClick={() => {
              // Never disabled for the missing remark: pressing it marks the field instead (redesign rule).
              if (back && !remarks.trim()) return setError("Say what needs to change.");
              onSubmit(remarks.trim());
            }}
          >
            {pending ? <ButtonSpinner /> : null}
            {c.label}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
