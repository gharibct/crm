"use client";

import * as React from "react";

import { AttachmentsPanel } from "@/components/attachments/attachments-panel";
import { AccountCombo } from "@/components/forms/account-combo";
import { ButtonSpinner, Field } from "@/components/forms/form-primitives";
import { Section } from "@/components/initiatives/initiative-form-drawer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { duplicatesOf, useCreateContact, useUpdateContact, type Contact, type ContactStatus, type Duplicate } from "@/lib/api/accounts";
import { ApiError } from "@/lib/api/client";
import { lookupsOf, useConfig } from "@/lib/api/config";
import { usePageBanner } from "@/stores/page-banner";
import { DuplicateNotice } from "./duplicate-notice";

export function ContactFormDrawer({
  open,
  contact,
  accountId,
  accountName,
  onClose,
}: {
  open: boolean;
  contact: Contact | null;
  accountId?: string;
  accountName?: string;
  onClose: () => void;
}) {
  return (
    <Sheet open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetContent className="lg:w-[42%]">
        {open ? <ContactForm key={contact?.id ?? "new"} contact={contact} accountId={accountId} accountName={accountName} onClose={onClose} /> : null}
      </SheetContent>
    </Sheet>
  );
}

function ContactForm({ contact, accountId, accountName, onClose }: { contact: Contact | null; accountId?: string; accountName?: string; onClose: () => void }) {
  const cfg = useConfig().data;
  const banner = usePageBanner();
  const create = useCreateContact();
  const update = useUpdateContact();
  const [duplicates, setDuplicates] = React.useState<Duplicate[]>([]);
  const [d, setD] = React.useState({
    account_id: contact?.account_id ?? accountId ?? null,
    first_name: contact?.first_name ?? "",
    last_name: contact?.last_name ?? "",
    designation: contact?.designation ?? "",
    department: contact?.department ?? "",
    email: contact?.email ?? "",
    mobile: contact?.mobile ?? "",
    office_phone: contact?.office_phone ?? "",
    account_role_id: contact?.account_role_id ?? "",
    status: (contact?.status ?? "Active") as ContactStatus,
    remarks: contact?.remarks ?? "",
  });
  const set = (patch: Partial<typeof d>) => setD((x) => ({ ...x, ...patch }));
  const pending = create.isPending || update.isPending;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!d.account_id || !d.first_name.trim() || !d.last_name.trim()) return banner.showError("Account, first name and last name are required.");
    const n = (v: string) => v.trim() || null;
    const body = {
      first_name: d.first_name.trim(), last_name: d.last_name.trim(), designation: n(d.designation), department: n(d.department),
      email: n(d.email), mobile: n(d.mobile), office_phone: n(d.office_phone), account_role_id: n(d.account_role_id), remarks: n(d.remarks),
    };
    const onError = (err: Error) => {
      if (err instanceof ApiError && err.code === "POSSIBLE_DUPLICATE") {
        setDuplicates(duplicatesOf(err.detail));
        banner.showWarning("Potential duplicate contacts found. Review them, then save again to create anyway.");
        return;
      }
      banner.showError(err instanceof ApiError ? err.message : "Could not save the contact.");
    };
    if (contact) update.mutate({ id: contact.id, ...body, status: d.status }, { onSuccess: () => { banner.showSuccess("Contact updated."); onClose(); }, onError });
    else create.mutate({ ...body, account_id: d.account_id, ignore_duplicates: duplicates.length > 0 }, { onSuccess: (c) => { banner.showSuccess(`${c.full_name} added.`); onClose(); }, onError });
  };

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <SheetHeader>
        <SheetTitle>{contact ? `Edit ${contact.full_name}` : "New contact"}</SheetTitle>
        <SheetDescription>
          {contact ? `${contact.code} · ${contact.account_name}` : "A contact belongs to exactly one account. Someone who moves to another organization gets a new contact there."}
        </SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-6 overflow-y-auto px-6 py-4">
        <DuplicateNotice duplicates={duplicates} hrefBase="/contacts" />
        <Section title="Contact">
          <Field label="Account" required className="col-span-2" hint={contact ? "The account cannot change." : undefined}>
            <AccountCombo value={d.account_id} onChange={(id) => set({ account_id: id })} selectableOnly={false} disabled={!!contact || !!accountId} initialLabel={contact?.account_name ?? accountName} />
          </Field>
          <Field label="First Name" htmlFor="ct-first" required>
            <Input id="ct-first" className="h-11" value={d.first_name} onChange={(e) => { set({ first_name: e.target.value }); setDuplicates([]); }} />
          </Field>
          <Field label="Last Name" htmlFor="ct-last" required>
            <Input id="ct-last" className="h-11" value={d.last_name} onChange={(e) => { set({ last_name: e.target.value }); setDuplicates([]); }} />
          </Field>
          <Field label="Designation / Job Title" htmlFor="ct-title">
            <Input id="ct-title" className="h-11" value={d.designation} onChange={(e) => set({ designation: e.target.value })} />
          </Field>
          <Field label="Department" htmlFor="ct-dept">
            <Input id="ct-dept" className="h-11" value={d.department} onChange={(e) => set({ department: e.target.value })} />
          </Field>
          <Field label="Business Email" htmlFor="ct-email" hint="Unique across contacts.">
            <Input id="ct-email" type="email" className="h-11" value={d.email} onChange={(e) => set({ email: e.target.value })} />
          </Field>
          <Field label="Mobile Number" htmlFor="ct-mobile">
            <Input id="ct-mobile" className="h-11" value={d.mobile} onChange={(e) => set({ mobile: e.target.value })} />
          </Field>
          <Field label="Office Phone" htmlFor="ct-office">
            <Input id="ct-office" className="h-11" value={d.office_phone} onChange={(e) => set({ office_phone: e.target.value })} />
          </Field>
          <Field label="Account-level role" htmlFor="ct-role" hint="The contact's role at the account; initiative roles are set per initiative.">
            <NativeSelect id="ct-role" value={d.account_role_id} onChange={(e) => set({ account_role_id: e.target.value })}>
              <option value="">Not set</option>
              {lookupsOf(cfg, "CONTACT_ROLE", true).filter((l) => l.is_active || l.id === d.account_role_id).map((l) => (
                <option key={l.id} value={l.id}>{l.label}</option>
              ))}
            </NativeSelect>
          </Field>
          {contact ? (
            <Field label="Contact Status" htmlFor="ct-status" hint="Inactive contacts are not offered in new transactions; history stays.">
              <NativeSelect id="ct-status" value={d.status} onChange={(e) => set({ status: e.target.value as ContactStatus })}>
                <option value="Active">Active</option>
                <option value="Inactive">Inactive</option>
              </NativeSelect>
            </Field>
          ) : null}
          <Field label="Remarks" htmlFor="ct-remarks" className="col-span-2">
            <Textarea id="ct-remarks" value={d.remarks} onChange={(e) => set({ remarks: e.target.value })} />
          </Field>
        </Section>
        {contact ? <AttachmentsPanel entityType="contact" entityId={contact.id} /> : null}
      </div>
      <SheetFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={pending}>Cancel</Button>
        <Button type="submit" disabled={pending}>
          {pending ? <ButtonSpinner /> : null}
          {contact ? "Save changes" : duplicates.length ? "Create anyway" : "Add contact"}
        </Button>
      </SheetFooter>
    </form>
  );
}
