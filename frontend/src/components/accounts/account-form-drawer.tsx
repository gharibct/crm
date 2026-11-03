"use client";

import * as React from "react";

import { AttachmentsPanel } from "@/components/attachments/attachments-panel";
import { EntryFields, type FieldDef, useEntryValues } from "@/components/forms/entry-form";
import { ButtonSpinner, Field } from "@/components/forms/form-primitives";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useCreateAccount, useUpdateAccount, type Account } from "@/lib/api/accounts";
import { ASSIGNING_ROLES } from "@/lib/api/auth";
import { ApiError } from "@/lib/api/client";
import { usePageBanner } from "@/stores/page-banner";
import { useRole } from "@/stores/session";

const FIELDS: FieldDef[] = [
  { key: "name", label: "Account name", kind: "text", mandatory: true, fullWidth: true },
  { key: "industry", label: "Industry", kind: "text" },
  { key: "geography", label: "Geography", kind: "text" },
  { key: "city", label: "City", kind: "text" },
  { key: "email", label: "Email", kind: "text" },
  { key: "phone", label: "Phone", kind: "text" },
  { key: "remarks", label: "Remarks", kind: "textarea" },
];

const toValues = (a: Account | null): Record<string, string> => ({
  name: a?.name ?? "",
  industry: a?.industry ?? "",
  geography: a?.geography ?? "",
  city: a?.city ?? "",
  email: a?.email ?? "",
  phone: a?.phone ?? "",
  remarks: a?.remarks ?? "",
});

export function AccountFormDrawer({
  open,
  account,
  onClose,
  onSaved,
}: {
  open: boolean;
  account: Account | null;
  onClose: () => void;
  onSaved?: (a: Account) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetContent>
        <AccountForm account={account} onClose={onClose} onSaved={onSaved} />
      </SheetContent>
    </Sheet>
  );
}

function AccountForm({ account, onClose, onSaved }: { account: Account | null; onClose: () => void; onSaved?: (a: Account) => void }) {
  const role = useRole();
  const { values, set } = useEntryValues(toValues(account));
  const [ownerId, setOwnerId] = React.useState<string | null>(account?.owner_id ?? null);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const create = useCreateAccount();
  const update = useUpdateAccount();
  const banner = usePageBanner();
  const pending = create.isPending || update.isPending;
  const canAssign = !!role && ASSIGNING_ROLES.includes(role);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!values.name?.trim()) {
      setErrors({ name: "Account name is required." });
      return;
    }
    setErrors({});
    const payload = {
      name: values.name.trim(),
      industry: values.industry || null,
      geography: values.geography || null,
      city: values.city || null,
      email: values.email || null,
      phone: values.phone || null,
      remarks: values.remarks || null,
      owner_id: ownerId,
    };
    const onError = (err: Error) => banner.showError(err instanceof ApiError ? err.message : "Could not save the account.");
    const onSuccess = (saved: Account) => {
      banner.showSuccess(`${saved.name} ${account ? "updated" : "created"}.`);
      onSaved?.(saved);
      onClose();
    };
    if (account) update.mutate({ id: account.id, ...payload }, { onSuccess, onError });
    else create.mutate(payload, { onSuccess, onError });
  };

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <SheetHeader>
        <SheetTitle>{account ? `Edit ${account.name}` : "New account"}</SheetTitle>
        <SheetDescription>A customer organisation. Accounts are shared across the sales team.</SheetDescription>
      </SheetHeader>
      <div className="flex-1 overflow-y-auto px-6 py-4">
        <EntryFields
          defs={FIELDS}
          values={values}
          set={set}
          errors={errors}
          columns={2}
          trailingAfter="phone"
          trailing={
            canAssign ? (
              <Field label="Account owner" hint="Defaults to you.">
                <ResourcePicker value={ownerId} onChange={setOwnerId} initialLabel={account?.owner_name} />
              </Field>
            ) : undefined
          }
        />
        <div className="mt-6 border-t border-slate-100 pt-4">
          {account ? <AttachmentsPanel entityType="account" entityId={account.id} /> : <p className="text-sm text-slate-500">Save the account first to attach files.</p>}
        </div>
      </div>
      <SheetFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? <ButtonSpinner /> : null}
          {account ? "Save changes" : "Create account"}
        </Button>
      </SheetFooter>
    </form>
  );
}
