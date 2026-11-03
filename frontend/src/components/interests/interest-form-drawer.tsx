"use client";

import * as React from "react";

import { AttachmentsPanel } from "@/components/attachments/attachments-panel";
import { AccountCombo } from "@/components/forms/account-combo";
import { ButtonSpinner, Field } from "@/components/forms/form-primitives";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { ASSIGNING_ROLES } from "@/lib/api/auth";
import { ApiError } from "@/lib/api/client";
import { INTEREST_STATUSES, useCreateInterest, useUpdateInterest, type Interest, type InterestStatus } from "@/lib/api/leads";
import { usePageBanner } from "@/stores/page-banner";
import { useRole } from "@/stores/session";

export function InterestFormDrawer({
  open,
  interest,
  onClose,
  onSaved,
}: {
  open: boolean;
  interest: Interest | null;
  onClose: () => void;
  onSaved?: (i: Interest) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetContent>
        <InterestForm interest={interest} onClose={onClose} onSaved={onSaved} />
      </SheetContent>
    </Sheet>
  );
}

function InterestForm({ interest, onClose, onSaved }: { interest: Interest | null; onClose: () => void; onSaved?: (i: Interest) => void }) {
  const role = useRole();
  const [title, setTitle] = React.useState(interest?.title ?? "");
  const [accountId, setAccountId] = React.useState<string | null>(interest?.account_id ?? null);
  const [ownerId, setOwnerId] = React.useState<string | null>(interest?.owner_id ?? null);
  const [status, setStatus] = React.useState<InterestStatus>(interest?.status ?? "Exploring");
  const [description, setDescription] = React.useState(interest?.description ?? "");
  const [remarks, setRemarks] = React.useState(interest?.remarks ?? "");
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const create = useCreateInterest();
  const update = useUpdateInterest();
  const banner = usePageBanner();
  const pending = create.isPending || update.isPending;
  const canAssign = !!role && ASSIGNING_ROLES.includes(role);
  const linked = (interest?.opportunity_ids.length ?? 0) > 0;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (!title.trim()) next.title = "Title is required.";
    if (!accountId) next.account = "Account is required.";
    setErrors(next);
    if (Object.keys(next).length) return;
    const payload = { title: title.trim(), account_id: accountId!, owner_id: ownerId, status, description: description || null, remarks: remarks || null };
    const onError = (err: Error) => banner.showError(err instanceof ApiError ? err.message : "Could not save the sales interest.");
    const onSuccess = (saved: Interest) => {
      banner.showSuccess(interest ? "Sales interest updated." : "Sales interest created.");
      onSaved?.(saved);
      onClose();
    };
    if (interest) update.mutate({ id: interest.id, ...payload }, { onSuccess, onError });
    else create.mutate(payload, { onSuccess, onError });
  };

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <SheetHeader>
        <SheetTitle>{interest ? "Edit sales interest" : "New sales interest"}</SheetTitle>
        <SheetDescription>An exploratory discussion with a customer before a qualified opportunity exists. Never counted as pipeline.</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4">
        <Field label="Interest title" htmlFor="si-title" required error={errors.title}>
          <Input id="si-title" className="h-11" value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Account" required error={errors.account} hint={linked ? "Unlink its opportunities to change the account." : undefined}>
            <AccountCombo value={accountId} onChange={setAccountId} initialLabel={interest?.account_name} disabled={linked} />
          </Field>
          <Field label="Status" htmlFor="si-status">
            <NativeSelect id="si-status" value={status} onChange={(e) => setStatus(e.target.value as InterestStatus)}>
              {INTEREST_STATUSES.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </NativeSelect>
          </Field>
          {canAssign ? (
            <Field label="Owner" hint="Defaults to you.">
              <ResourcePicker value={ownerId} onChange={setOwnerId} roleCodes={["SALESPERSON", "SALES_MANAGER", "SALES_HEAD"]} initialLabel={interest?.owner_name} />
            </Field>
          ) : null}
        </div>
        <Field label="Description" htmlFor="si-desc">
          <Textarea id="si-desc" rows={4} value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <Field label="Remarks" htmlFor="si-remarks">
          <Textarea id="si-remarks" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
        </Field>
        <div className="border-t border-slate-100 pt-4">
          {interest ? <AttachmentsPanel entityType="interest" entityId={interest.id} /> : <p className="text-sm text-slate-500">Save first to attach files.</p>}
        </div>
      </div>
      <SheetFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? <ButtonSpinner /> : null}
          {interest ? "Save changes" : "Create"}
        </Button>
      </SheetFooter>
    </form>
  );
}
