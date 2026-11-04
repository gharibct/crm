"use client";

import * as React from "react";
import Link from "next/link";

import { AttachmentsPanel } from "@/components/attachments/attachments-panel";
import { AccountCombo } from "@/components/forms/account-combo";
import { ChoiceChips } from "@/components/forms/choice-chips";
import { ButtonSpinner, Field } from "@/components/forms/form-primitives";
import { Section } from "@/components/forms/form-section";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { duplicatesOf, useAccount, useContacts, useCreateContact, useUpdateContact, type Contact, type ContactStatus, type Duplicate } from "@/lib/api/accounts";
import { ApiError } from "@/lib/api/client";
import { lookupsOf, useConfig } from "@/lib/api/config";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";
import { departmentMismatch, dialCodeOf, foreignEmailDomain, joinPhone, splitPhone } from "./contact-hints";
import { DuplicateNotice } from "./duplicate-notice";

// Add / edit contact drawer (design-ideas/customers/ContactForm.dc.html, REVIEW items 23-28):
// account first (pre-filled from context) with the people already there, department chips with a
// title check, inline email checks, role cards showing who holds each role, dialling codes,
// Save & add another, and an Active checkbox when editing.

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

function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = React.useState(value);
  React.useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

const emptyForm = (accountId: string | null) => ({
  account_id: accountId,
  first_name: "",
  last_name: "",
  designation: "",
  department_id: null as string | null,
  email: "",
  mobile: "",
  office_phone: "",
  account_role_id: "",
  status: "Active" as ContactStatus,
  remarks: "",
});

/** The people already at the chosen account, so a duplicate or a missing role is visible before saving. */
function ExistingPeople({ people, loading }: { people: Contact[]; loading: boolean }) {
  if (loading) return <p className="text-xs text-ink-muted">Loading the account&apos;s contacts…</p>;
  if (!people.length) return <p className="rounded-lg border border-dashed border-line px-3 py-2 text-xs text-ink-muted">No contacts at this account yet.</p>;
  return (
    <p className="rounded-lg border border-line-soft bg-surface-subtle px-3 py-2 text-xs text-ink-body">
      <b>{people.length} {people.length === 1 ? "contact" : "contacts"} already:</b>{" "}
      {people.map((p) => `${p.full_name}${p.account_role ? ` (${p.account_role})` : ""}${p.status === "Inactive" ? " · inactive" : ""}`).join(", ")}
    </p>
  );
}

function ContactForm({ contact, accountId, accountName, onClose }: { contact: Contact | null; accountId?: string; accountName?: string; onClose: () => void }) {
  const cfg = useConfig().data;
  const banner = usePageBanner();
  const create = useCreateContact();
  const update = useUpdateContact();
  const firstRef = React.useRef<HTMLInputElement>(null);
  const [duplicates, setDuplicates] = React.useState<Duplicate[]>([]);
  const [d, setD] = React.useState(() =>
    contact
      ? {
          account_id: contact.account_id as string | null,
          first_name: contact.first_name,
          last_name: contact.last_name,
          designation: contact.designation ?? "",
          department_id: contact.department_id as string | null,
          email: contact.email ?? "",
          mobile: contact.mobile ?? "",
          office_phone: contact.office_phone ?? "",
          account_role_id: contact.account_role_id ?? "",
          status: contact.status,
          remarks: contact.remarks ?? "",
        }
      : emptyForm(accountId ?? null)
  );
  const set = (patch: Partial<typeof d>) => setD((x) => ({ ...x, ...patch }));
  const pending = create.isPending || update.isPending;

  const account = useAccount(d.account_id ?? "").data;
  const accountPeople = useContacts({ account_id: d.account_id ?? "" }, 0, 100, !!d.account_id);
  const people = accountPeople.data?.items ?? [];

  const departments = lookupsOf(cfg, "DEPARTMENT", true).filter((l) => l.is_active || l.id === d.department_id);
  const departmentLabel = departments.find((l) => l.id === d.department_id)?.label;
  const titleWarning = departmentMismatch(d.designation, departmentLabel);

  // Email: unique across contacts (checked as you type; the API still enforces it) and a domain hint.
  const email = d.email.trim().toLowerCase();
  const debouncedEmail = useDebounced(email);
  const emailLookup = useContacts({ search: debouncedEmail }, 0, 10, debouncedEmail.includes("@") && debouncedEmail.length >= 5);
  const emailOwner = email && email === debouncedEmail
    ? (emailLookup.data?.items ?? []).find((c) => c.email?.toLowerCase() === email && c.id !== contact?.id)
    : undefined;
  const foreignDomain = foreignEmailDomain(d.email, account?.website);

  const dial = dialCodeOf(account?.phone);
  const mobile = splitPhone(d.mobile, dial);
  const office = splitPhone(d.office_phone, dial);

  const roles = lookupsOf(cfg, "CONTACT_ROLE", true).filter((l) => l.is_active || l.id === d.account_role_id);
  const holdersOf = (roleId: string) => people.filter((p) => p.status === "Active" && p.account_role_id === roleId && p.id !== contact?.id).map((p) => p.full_name);

  const canSave = !!d.account_id && !!d.first_name.trim() && !!d.last_name.trim() && !emailOwner;
  const footHint = emailOwner ? "Fix the duplicate email first" : !d.account_id ? "Choose the account first" : "Account, first and last name are required";

  const save = (addAnother: boolean) => {
    if (!canSave || !d.account_id) return banner.showError(footHint + ".");
    const n = (v: string) => v.trim() || null;
    const body = {
      first_name: d.first_name.trim(), last_name: d.last_name.trim(), designation: n(d.designation), department_id: d.department_id,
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
    if (contact) {
      update.mutate({ id: contact.id, ...body, status: d.status }, { onSuccess: () => { banner.showSuccess("Contact updated."); onClose(); }, onError });
      return;
    }
    create.mutate({ ...body, account_id: d.account_id, ignore_duplicates: duplicates.length > 0 }, {
      onSuccess: (c) => {
        banner.showSuccess(`${c.full_name} added.`);
        if (!addAnother) return onClose();
        // Same account, a clean slate for the next person.
        setD(emptyForm(d.account_id));
        setDuplicates([]);
        firstRef.current?.focus();
      },
      onError,
    });
  };

  const warn = "mt-1.5 text-xs font-medium text-warning";
  return (
    <form onSubmit={(e) => { e.preventDefault(); save(false); }} className="flex min-h-0 flex-1 flex-col">
      <SheetHeader>
        <SheetTitle>{contact ? `Edit ${contact.full_name}` : "New contact"}</SheetTitle>
        <SheetDescription>
          {contact ? `${contact.code} · ${contact.account_name}` : "A contact belongs to exactly one account. Someone who moves to another organization gets a new contact there."}
        </SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-6 overflow-y-auto px-6 py-4">
        <DuplicateNotice duplicates={duplicates} hrefBase="/contacts" />
        <Section title="Account">
          <Field
            label="Account"
            required
            className="col-span-2"
            hint={contact ? "The account cannot change." : accountId ? undefined : "Pre-filled when you add a contact from an account or initiative."}
          >
            <AccountCombo value={d.account_id} onChange={(id) => set({ account_id: id, account_role_id: "" })} selectableOnly={false} disabled={!!contact || !!accountId} initialLabel={contact?.account_name ?? accountName} />
          </Field>
          {d.account_id ? <div className="col-span-2"><ExistingPeople people={people.filter((p) => p.id !== contact?.id)} loading={accountPeople.isLoading} /></div> : null}
        </Section>

        <Section title="Person">
          <Field label="First Name" htmlFor="ct-first" required>
            <Input id="ct-first" ref={firstRef} className="h-11" value={d.first_name} onChange={(e) => { set({ first_name: e.target.value }); setDuplicates([]); }} />
          </Field>
          <Field label="Last Name" htmlFor="ct-last" required>
            <Input id="ct-last" className="h-11" value={d.last_name} onChange={(e) => { set({ last_name: e.target.value }); setDuplicates([]); }} />
          </Field>
          <Field label="Designation / Job Title" htmlFor="ct-title" className="col-span-2">
            <Input id="ct-title" className="h-11" placeholder="e.g. Head of Digital" value={d.designation} onChange={(e) => set({ designation: e.target.value })} />
          </Field>
          <Field label="Department" className="col-span-2">
            <ChoiceChips
              ariaLabel="Department"
              allowEmpty
              options={departments.map((l) => ({ value: l.id, label: l.label }))}
              value={d.department_id}
              onChange={(id) => set({ department_id: id })}
            />
            {titleWarning ? <p className={warn}>{titleWarning}</p> : null}
          </Field>
        </Section>

        <Section title="How to reach them">
          <Field
            label="Business Email"
            htmlFor="ct-email"
            className="col-span-2"
            hint={foreignDomain || emailOwner ? undefined : "Unique across contacts."}
            error={emailOwner ? "This email already belongs to another contact." : undefined}
          >
            <Input
              id="ct-email"
              type="email"
              className="h-11"
              placeholder={domainPlaceholder(account?.website)}
              value={d.email}
              onChange={(e) => set({ email: e.target.value })}
            />
            {emailOwner ? (
              <p className="mt-1 text-xs">
                <Link href={`/contacts/${emailOwner.id}`} className="font-semibold text-link hover:underline">Open {emailOwner.full_name} ({emailOwner.account_name})</Link> instead.
              </p>
            ) : null}
            {foreignDomain && !emailOwner ? (
              <p className={warn}>The domain {foreignDomain} isn&apos;t the account website&apos;s. That&apos;s fine for personal or partner emails; otherwise check it.</p>
            ) : null}
          </Field>
          <PhoneField id="ct-mobile" label="Mobile Number" parts={mobile} dial={dial} onChange={(rest) => set({ mobile: joinPhone(mobile.addon, rest) })} />
          <PhoneField id="ct-office" label="Office Phone" parts={office} dial={dial} onChange={(rest) => set({ office_phone: joinPhone(office.addon, rest) })} />
        </Section>

        <section>
          <div className="mb-3">
            <h3 className="text-sm font-bold text-slate-900">Role at the account</h3>
            <p className="text-xs text-slate-500">Roles on a specific deal are set inside each initiative&apos;s Contacts tab.</p>
          </div>
          <div role="radiogroup" aria-label="Account-level role" className="grid grid-cols-2 gap-2">
            {roles.map((r) => {
              const on = d.account_role_id === r.id;
              const holders = holdersOf(r.id);
              return (
                <button
                  key={r.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  // Clicking the chosen card again clears the role (it is optional).
                  onClick={() => set({ account_role_id: on ? "" : r.id })}
                  className={cn(
                    "flex flex-col gap-0.5 rounded-lg border px-3 py-2.5 text-left transition-colors",
                    on ? "border-2 border-brand bg-brand-wash" : "border-field-border bg-field-bg hover:border-brand-border"
                  )}
                >
                  <span className="flex items-center gap-1.5 text-[13px] font-bold text-ink">
                    {r.label}
                    {r.is_key_role ? <span className="rounded-full bg-brand-soft px-1.5 text-[10px] font-bold text-brand-dark">Key</span> : null}
                  </span>
                  {r.description ? <span className="text-xs font-normal text-ink-muted">{r.description}</span> : null}
                  {holders.length ? <span className="text-[11px] font-semibold text-brand-dark">Already: {holders.join(", ")}</span> : null}
                </button>
              );
            })}
          </div>
        </section>

        {contact ? (
          <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-line px-3 py-2.5">
            <Checkbox checked={d.status === "Active"} onCheckedChange={(v) => set({ status: v === true ? "Active" : "Inactive" })} />
            <span className="text-[13px] font-semibold text-ink">Active</span>
            <span className="text-xs text-ink-muted">Untick when they leave the company. Their history stays.</span>
          </label>
        ) : null}

        <Section title="Notes">
          <Field label="Remarks" htmlFor="ct-remarks" className="col-span-2">
            <Textarea id="ct-remarks" placeholder="e.g. Prefers WhatsApp, met at GITEX" value={d.remarks} onChange={(e) => set({ remarks: e.target.value })} />
          </Field>
        </Section>
        {contact ? <AttachmentsPanel entityType="contact" entityId={contact.id} /> : null}
      </div>
      <SheetFooter>
        <span className="mr-auto self-center text-xs text-ink-muted">{canSave ? "" : footHint}</span>
        <Button type="button" variant="outline" onClick={onClose} disabled={pending}>Cancel</Button>
        {!contact ? (
          <Button type="button" variant="outline" className="border-brand text-brand" disabled={pending || !canSave} onClick={() => save(true)}>
            Save &amp; add another
          </Button>
        ) : null}
        <Button type="submit" disabled={pending || !canSave}>
          {pending ? <ButtonSpinner /> : null}
          {contact ? "Save changes" : duplicates.length ? "Create anyway" : "Add contact"}
        </Button>
      </SheetFooter>
    </form>
  );
}

const domainPlaceholder = (website: string | null | undefined) => {
  const host = (website ?? "").trim().toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").split(/[/?#]/)[0];
  return host ? `name@${host}` : "name@company.com";
};

function PhoneField({ id, label, parts, dial, onChange }: { id: string; label: string; parts: { addon: string | null; rest: string }; dial: string | null; onChange: (rest: string) => void }) {
  return (
    <Field label={label} htmlFor={id} hint={dial ? undefined : "Include the country code."}>
      <div className="flex">
        {parts.addon ? (
          <span className="flex h-11 items-center rounded-l-lg border border-r-0 border-field-border bg-surface-subtle px-3 text-sm font-medium text-ink-body">{parts.addon}</span>
        ) : null}
        <Input id={id} type="tel" className={cn("h-11", parts.addon && "rounded-l-none")} value={parts.rest} onChange={(e) => onChange(e.target.value)} />
      </div>
    </Field>
  );
}
