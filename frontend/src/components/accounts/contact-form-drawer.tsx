"use client";

import * as React from "react";

import { AttachmentsPanel } from "@/components/attachments/attachments-panel";
import { AccountCombo } from "@/components/forms/account-combo";
import { EntryFields, type FieldDef, useEntryValues } from "@/components/forms/entry-form";
import { ButtonSpinner, Field } from "@/components/forms/form-primitives";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useCreateContact, useUpdateContact, type Contact } from "@/lib/api/accounts";
import { ApiError } from "@/lib/api/client";
import { usePageBanner } from "@/stores/page-banner";

const FIELDS: FieldDef[] = [
  { key: "name", label: "Name", kind: "text", mandatory: true, fullWidth: true },
  { key: "designation", label: "Designation", kind: "text" },
  { key: "email", label: "Email", kind: "text" },
  { key: "phone", label: "Phone", kind: "text" },
  { key: "remarks", label: "Remarks", kind: "textarea" },
];

export function ContactFormDrawer({
  open,
  contact,
  accountId,
  onClose,
}: {
  open: boolean;
  contact: Contact | null;
  /** Pre-selects the account when adding from an account page. */
  accountId?: string;
  onClose: () => void;
}) {
  return (
    <Sheet open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetContent>
        <ContactForm contact={contact} accountId={accountId} onClose={onClose} />
      </SheetContent>
    </Sheet>
  );
}

function ContactForm({ contact, accountId, onClose }: { contact: Contact | null; accountId?: string; onClose: () => void }) {
  const { values, set } = useEntryValues({
    name: contact?.name ?? "",
    designation: contact?.designation ?? "",
    email: contact?.email ?? "",
    phone: contact?.phone ?? "",
    remarks: contact?.remarks ?? "",
  });
  const [account, setAccount] = React.useState<string | null>(contact?.account_id ?? accountId ?? null);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const create = useCreateContact();
  const update = useUpdateContact();
  const banner = usePageBanner();
  const pending = create.isPending || update.isPending;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (!values.name?.trim()) next.name = "Name is required.";
    if (!account) next.account = "Account is required.";
    setErrors(next);
    if (Object.keys(next).length) return;
    const payload = {
      account_id: account!,
      name: values.name.trim(),
      designation: values.designation || null,
      email: values.email || null,
      phone: values.phone || null,
      remarks: values.remarks || null,
    };
    const onError = (err: Error) => banner.showError(err instanceof ApiError ? err.message : "Could not save the contact.");
    const onSuccess = () => {
      banner.showSuccess(`${payload.name} ${contact ? "updated" : "added"}.`);
      onClose();
    };
    if (contact) update.mutate({ id: contact.id, ...payload }, { onSuccess, onError });
    else create.mutate(payload, { onSuccess, onError });
  };

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <SheetHeader>
        <SheetTitle>{contact ? `Edit ${contact.name}` : "New contact"}</SheetTitle>
        <SheetDescription>A person at a customer account.</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4">
        <Field label="Account" required error={errors.account}>
          <AccountCombo value={account} onChange={setAccount} initialLabel={contact?.account_name} disabled={!!accountId && !contact} />
        </Field>
        <EntryFields defs={FIELDS} values={values} set={set} errors={errors} columns={2} />
        <div className="border-t border-slate-100 pt-4">
          {contact ? <AttachmentsPanel entityType="contact" entityId={contact.id} /> : <p className="text-sm text-slate-500">Save the contact first to attach files.</p>}
        </div>
      </div>
      <SheetFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? <ButtonSpinner /> : null}
          {contact ? "Save changes" : "Add contact"}
        </Button>
      </SheetFooter>
    </form>
  );
}
