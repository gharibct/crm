"use client";

import { ButtonSpinner } from "@/components/forms/form-primitives";
import { Section } from "@/components/forms/form-section";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { duplicatesOf, useCreateContact } from "@/lib/api/accounts";
import { ApiError } from "@/lib/api/client";
import { usePageBanner } from "@/stores/page-banner";
import { useContactForm } from "./contact-form-fields";
import { DuplicateNotice } from "./duplicate-notice";

// Quick-add contact drawer, opened from inside the activity drawer so a new person can be named on the activity
// without leaving it. Every other add / edit is the full page (/contacts/new, /contacts/[id]/edit, decision
// 2026-11-24); both use the same fields and checks (contact-form-fields).

export function ContactFormDrawer({ open, accountId, accountName, onClose }: { open: boolean; accountId: string; accountName?: string; onClose: () => void }) {
  return (
    <Sheet open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetContent className="lg:w-[42%]">{open ? <QuickAddContact accountId={accountId} accountName={accountName} onClose={onClose} /> : null}</SheetContent>
    </Sheet>
  );
}

function QuickAddContact({ accountId, accountName, onClose }: { accountId: string; accountName?: string; onClose: () => void }) {
  const banner = usePageBanner();
  const create = useCreateContact();
  const form = useContactForm({ contact: null, accountId, accountName, accountLocked: true });

  const save = () => {
    if (form.emailOwner) return banner.showWarning("This email already belongs to another contact.");
    if (!form.markMissing()) return banner.showWarning("Please complete all required fields.");
    create.mutate(
      { ...form.body(), account_id: accountId, ignore_duplicates: form.duplicates.length > 0 },
      {
        onSuccess: (c) => {
          banner.showSuccess(`${c.full_name} added.`);
          onClose();
        },
        onError: (err) => {
          if (err instanceof ApiError && err.code === "POSSIBLE_DUPLICATE") {
            form.setDuplicates(duplicatesOf(err.detail));
            banner.showWarning("Potential duplicate contacts found. Review them, then save again to create anyway.");
            return;
          }
          banner.showError(err instanceof ApiError ? err.message : "Could not save the contact.");
        },
      },
    );
  };

  return (
    <form onSubmit={(e) => { e.preventDefault(); save(); }} className="flex min-h-0 flex-1 flex-col">
      <SheetHeader>
        <SheetTitle>New contact</SheetTitle>
        <SheetDescription>A contact belongs to exactly one account. Someone who moves to another organization gets a new contact there.</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-6 overflow-y-auto px-6 py-4">
        <DuplicateNotice duplicates={form.duplicates} hrefBase="/contacts" />
        <Section title="Account">
          <div className="col-span-2">{form.fields.account}</div>
          {form.fields.existing ? <div className="col-span-2">{form.fields.existing}</div> : null}
        </Section>
        <Section title="Person">
          {form.fields.firstName}
          {form.fields.lastName}
          <div className="col-span-2">{form.fields.designation}</div>
          <div className="col-span-2">{form.fields.department}</div>
        </Section>
        <Section title="How to reach them">
          <div className="col-span-2">{form.fields.email}</div>
          {form.fields.mobile}
          {form.fields.office}
        </Section>
        <section>
          <h3 className="mb-3 text-sm font-bold text-ink">Role at the account</h3>
          {form.fields.roles}
        </section>
        <Section title="Notes">
          <div className="col-span-2">{form.fields.remarks}</div>
        </Section>
      </div>
      <SheetFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={create.isPending}>Cancel</Button>
        <Button type="submit" disabled={create.isPending}>
          {create.isPending ? <ButtonSpinner /> : null}
          {form.duplicates.length ? "Create anyway" : "Add contact"}
        </Button>
      </SheetFooter>
    </form>
  );
}
