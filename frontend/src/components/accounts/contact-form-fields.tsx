"use client";

import * as React from "react";
import Link from "next/link";

import { fillForm } from "@/components/agents/draft-prefill";
import { AccountCombo } from "@/components/forms/account-combo";
import { ChoiceChips } from "@/components/forms/choice-chips";
import { Field } from "@/components/forms/form-primitives";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useAccount, useContacts, type Account, type Contact, type ContactPayload, type Duplicate } from "@/lib/api/accounts";
import { lookupsOf, useConfig } from "@/lib/api/config";
import { cn } from "@/lib/utils";
import { departmentMismatch, dialCodeOf, foreignEmailDomain, joinPhone, splitPhone } from "./contact-hints";

// The contact form's state, checks and field controls (design-ideas/customers/ContactForm.dc.html, REVIEW items
// 23-28), shared by the full-page form (/contacts/new, /contacts/[id]/edit) and the quick-add drawer inside the
// activity drawer, so the rules live once: account first with the people already there, department chips with a
// title check, inline email checks, role cards showing who holds each role, dialling codes from the account.
// Contact status is not here: it changes on the record's button bar.

export type ContactDraft = {
  account_id: string | null;
  first_name: string;
  last_name: string;
  designation: string;
  department_id: string | null;
  email: string;
  mobile: string;
  office_phone: string;
  account_role_id: string;
  remarks: string;
};

/** Labels for the save bar's "N unsaved changes" list. */
export const CONTACT_LABELS: Record<keyof ContactDraft, string> = {
  account_id: "Account", first_name: "First Name", last_name: "Last Name", designation: "Designation / Job Title",
  department_id: "Department", email: "Business Email", mobile: "Mobile Number", office_phone: "Office Phone",
  account_role_id: "Role at the account", remarks: "Remarks",
};

export const contactFieldId = (key: string) => `ct-${key}`;

export function contactDraft(contact: Contact | null, accountId: string | null): ContactDraft {
  return {
    account_id: contact?.account_id ?? accountId,
    first_name: contact?.first_name ?? "",
    last_name: contact?.last_name ?? "",
    designation: contact?.designation ?? "",
    department_id: contact?.department_id ?? null,
    email: contact?.email ?? "",
    mobile: contact?.mobile ?? "",
    office_phone: contact?.office_phone ?? "",
    account_role_id: contact?.account_role_id ?? "",
    remarks: contact?.remarks ?? "",
  };
}

/** The people already at the chosen account, so a duplicate or a missing role is visible before saving. */
function ExistingPeople({ people, loading }: { people: Contact[]; loading: boolean }) {
  if (loading) return <p className="text-xs text-ink-muted">Loading the account&apos;s contacts…</p>;
  if (!people.length) return <p className="rounded-lg border border-dashed border-line px-3 py-2 text-xs text-ink-muted">No contacts at this account yet.</p>;
  return (
    <p className="rounded-lg border border-line-soft bg-surface-subtle px-3 py-2 text-xs text-ink-body">
      <b>
        {people.length} {people.length === 1 ? "contact" : "contacts"} already:
      </b>{" "}
      {people.map((p) => `${p.full_name}${p.account_role ? ` (${p.account_role})` : ""}${p.status === "Inactive" ? " · inactive" : ""}`).join(", ")}
    </p>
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

export type MissingField = "account_id" | "first_name" | "last_name";

/** State, checks and controls of the contact form. `accountLocked`: the account is fixed (editing, or opened from
 *  an account). Required fields are marked only after a save attempt (`markMissing`). */
export function useContactForm({
  contact,
  accountId,
  accountName,
  accountLocked,
  values,
}: {
  contact: Contact | null;
  accountId?: string;
  accountName?: string;
  accountLocked: boolean;
  values?: Record<string, unknown>; // New: from an assistant draft
}) {
  const cfg = useConfig().data;
  const firstRef = React.useRef<HTMLInputElement>(null);
  const original = React.useMemo(() => contactDraft(contact, accountId ?? null), [contact, accountId]);
  const [d, setD] = React.useState<ContactDraft>(() => fillForm(original, values));
  const [duplicates, setDuplicates] = React.useState<Duplicate[]>([]);
  const [marked, setMarked] = React.useState<Set<MissingField>>(new Set());
  const set = (patch: Partial<ContactDraft>) => setD((x) => ({ ...x, ...patch }));

  const account: Account | undefined = useAccount(d.account_id ?? "").data;
  const accountPeople = useContacts({ account_id: d.account_id ?? "" }, 0, 100, !!d.account_id);
  const people = (accountPeople.data?.items ?? []).filter((p) => p.id !== contact?.id);

  const departments = lookupsOf(cfg, "DEPARTMENT", true).filter((l) => l.is_active || l.id === d.department_id);
  const departmentLabel = departments.find((l) => l.id === d.department_id)?.label;
  const titleWarning = departmentMismatch(d.designation, departmentLabel);

  // Email: unique across contacts (checked as you type; the API still enforces it) and a domain hint.
  const email = d.email.trim().toLowerCase();
  const debouncedEmail = useDebouncedValue(email, 300);
  const emailLookup = useContacts({ search: debouncedEmail }, 0, 10, debouncedEmail.includes("@") && debouncedEmail.length >= 5);
  const emailOwner =
    email && email === debouncedEmail ? (emailLookup.data?.items ?? []).find((c) => c.email?.toLowerCase() === email && c.id !== contact?.id) : undefined;
  const foreignDomain = foreignEmailDomain(d.email, account?.website);

  const dial = dialCodeOf(account?.phone);
  const mobile = splitPhone(d.mobile, dial);
  const office = splitPhone(d.office_phone, dial);

  const roles = lookupsOf(cfg, "CONTACT_ROLE", true).filter((l) => l.is_active || l.id === d.account_role_id);
  const holdersOf = (roleId: string) => people.filter((p) => p.status === "Active" && p.account_role_id === roleId).map((p) => p.full_name);

  const missing: MissingField[] = [
    ...(!d.account_id ? (["account_id"] as const) : []),
    ...(!d.first_name.trim() ? (["first_name"] as const) : []),
    ...(!d.last_name.trim() ? (["last_name"] as const) : []),
  ];
  // A mark clears as soon as the field is filled.
  const errorOf = (k: MissingField) => (marked.has(k) && missing.includes(k) ? "Required." : undefined);
  const changes = (Object.keys(CONTACT_LABELS) as (keyof ContactDraft)[]).filter((k) => d[k] !== original[k]);

  /** Marks the missing required fields and scrolls to the first; returns false when something is missing. */
  const markMissing = (): boolean => {
    setMarked(new Set(missing));
    if (!missing.length) return true;
    window.setTimeout(() => {
      const el = document.getElementById(contactFieldId(missing[0]));
      el?.scrollIntoView({ block: "center", behavior: "smooth" });
      el?.focus({ preventScroll: true });
    }, 50);
    return false;
  };

  const body = (): Omit<ContactPayload, "account_id"> => {
    const n = (v: string) => v.trim() || null;
    return {
      first_name: d.first_name.trim(), last_name: d.last_name.trim(), designation: n(d.designation), department_id: d.department_id,
      email: n(d.email), mobile: n(d.mobile), office_phone: n(d.office_phone), account_role_id: n(d.account_role_id), remarks: n(d.remarks),
    };
  };

  /** A clean slate for the next person at the same account ("Save & add another"). */
  const resetForNext = () => {
    setD(contactDraft(null, d.account_id));
    setDuplicates([]);
    setMarked(new Set());
    firstRef.current?.focus();
  };

  const warn = "mt-1.5 text-xs font-medium text-warning";
  const fields = {
    account: (
      <Field
        label="Account"
        htmlFor={contactFieldId("account_id")}
        required={!accountLocked}
        error={errorOf("account_id")}
        hint={contact ? "The account cannot change: someone who moves gets a new contact there." : accountLocked ? undefined : "Approved and not-yet-approved accounts can be chosen."}
      >
        <AccountCombo
          id={contactFieldId("account_id")}
          value={d.account_id}
          onChange={(id) => set({ account_id: id, account_role_id: "" })}
          selectableOnly={false}
          disabled={accountLocked}
          initialLabel={contact?.account_name ?? accountName}
        />
      </Field>
    ),
    existing: d.account_id ? <ExistingPeople people={people} loading={accountPeople.isLoading} /> : null,
    firstName: (
      <Field label="First Name" htmlFor={contactFieldId("first_name")} required error={errorOf("first_name")}>
        <Input id={contactFieldId("first_name")} ref={firstRef} className="h-11" value={d.first_name} onChange={(e) => { set({ first_name: e.target.value }); setDuplicates([]); }} />
      </Field>
    ),
    lastName: (
      <Field label="Last Name" htmlFor={contactFieldId("last_name")} required error={errorOf("last_name")}>
        <Input id={contactFieldId("last_name")} className="h-11" value={d.last_name} onChange={(e) => { set({ last_name: e.target.value }); setDuplicates([]); }} />
      </Field>
    ),
    designation: (
      <Field label="Designation / Job Title" htmlFor={contactFieldId("designation")}>
        <Input id={contactFieldId("designation")} className="h-11" placeholder="e.g. Head of Digital" value={d.designation} onChange={(e) => set({ designation: e.target.value })} />
      </Field>
    ),
    department: (
      <Field label="Department">
        <ChoiceChips
          ariaLabel="Department"
          allowEmpty
          options={departments.map((l) => ({ value: l.id, label: l.label }))}
          value={d.department_id}
          onChange={(id) => set({ department_id: id })}
        />
        {titleWarning ? <p className={warn}>{titleWarning}</p> : null}
      </Field>
    ),
    email: (
      <Field
        label="Business Email"
        htmlFor={contactFieldId("email")}
        hint={foreignDomain || emailOwner ? undefined : "Unique across contacts."}
        error={emailOwner ? "This email already belongs to another contact." : undefined}
      >
        <Input
          id={contactFieldId("email")}
          type="email"
          className="h-11"
          placeholder={domainPlaceholder(account?.website)}
          value={d.email}
          onChange={(e) => set({ email: e.target.value })}
        />
        {emailOwner ? (
          <p className="mt-1 text-xs">
            <Link href={`/contacts/${emailOwner.id}`} className="font-semibold text-link hover:underline">
              Open {emailOwner.full_name} ({emailOwner.account_name})
            </Link>{" "}
            instead.
          </p>
        ) : null}
        {foreignDomain && !emailOwner ? (
          <p className={warn}>The domain {foreignDomain} isn&apos;t the account website&apos;s. That&apos;s fine for personal or partner emails; otherwise check it.</p>
        ) : null}
      </Field>
    ),
    mobile: <PhoneField id={contactFieldId("mobile")} label="Mobile Number" parts={mobile} dial={dial} onChange={(rest) => set({ mobile: joinPhone(mobile.addon, rest) })} />,
    office: <PhoneField id={contactFieldId("office")} label="Office Phone" parts={office} dial={dial} onChange={(rest) => set({ office_phone: joinPhone(office.addon, rest) })} />,
    roles: (
      <div role="radiogroup" aria-label="Account-level role" className="grid grid-cols-1 gap-2 sm:grid-cols-2">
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
                on ? "border-2 border-brand bg-brand-wash" : "border-field-border bg-field-bg hover:border-brand-border",
              )}
            >
              <span className="flex items-center gap-1.5 text-sm font-bold text-ink">
                {r.label}
                {r.is_key_role ? <span className="rounded-full bg-brand-soft px-1.5 text-2xs font-bold text-brand-dark">Key</span> : null}
              </span>
              {r.description ? <span className="text-xs font-normal text-ink-muted">{r.description}</span> : null}
              {holders.length ? <span className="text-2xs font-semibold text-brand-dark">Already: {holders.join(", ")}</span> : null}
            </button>
          );
        })}
      </div>
    ),
    remarks: (
      <Field label="Remarks" htmlFor={contactFieldId("remarks")}>
        <Textarea id={contactFieldId("remarks")} placeholder="e.g. Prefers WhatsApp, met at GITEX" value={d.remarks} onChange={(e) => set({ remarks: e.target.value })} />
      </Field>
    ),
  };

  return {
    d, setD, set, original, changes, dirty: changes.length > 0, account, emailOwner, missing, markMissing, body,
    duplicates, setDuplicates, resetForNext, departmentLabel, roleLabel: roles.find((r) => r.id === d.account_role_id)?.label,
    fields,
  };
}
