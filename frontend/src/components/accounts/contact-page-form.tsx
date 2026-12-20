"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, ChevronLeft } from "lucide-react";

import type { DraftPrefill } from "@/components/agents/draft-prefill";
import { AttachmentsPanel } from "@/components/attachments/attachments-panel";
import { ConfirmationDialog } from "@/components/forms/confirmation-dialog";
import { ButtonSpinner } from "@/components/forms/form-primitives";
import { GatedButton } from "@/components/forms/gated-button";
import { useLeaveGuard } from "@/components/forms/leave-guard";
import { StickyActionBar } from "@/components/forms/sticky-action-bar";
import { FormSection, RecordBackBar, TitlePill } from "@/components/opportunities/record-parts";
import { PageBanner } from "@/components/shell/page-banner";
import { Button } from "@/components/ui/button";
import { duplicatesOf, useCreateContact, useUpdateContact, type Contact } from "@/lib/api/accounts";
import { ApiError } from "@/lib/api/client";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";
import { ContactAvatar, ContactStatusChip } from "./contact-parts";
import { CONTACT_LABELS, useContactForm } from "./contact-form-fields";
import { DuplicateNotice } from "./duplicate-notice";

// Full-page contact form (decision 2026-11-24, replaces the drawer; laid out like the account and Opportunity
// New pages): numbered section cards on the left, a preview + checklist rail on the right, the save bar at the
// bottom. New (/contacts/new) and Edit (/contacts/[id]/edit) share it; the fields and checks are the shared
// contact-form-fields. After Create the new contact opens in edit mode.

export type ContactPreset = { account_id?: string; account_name?: string; from?: "account" | "contacts" };

/** Back link (href + label) for the New contact page: where it was opened from. */
function backOf(preset: ContactPreset | undefined): { href: string; label: string } {
  if (preset?.from === "account" && preset.account_id) return { href: `/accounts/${preset.account_id}`, label: preset.account_name || "Account" };
  return { href: "/contacts", label: "Contacts" };
}

const Grid = ({ children }: { children: React.ReactNode }) => <div className="grid grid-cols-1 gap-x-6 gap-y-[18px] sm:grid-cols-2">{children}</div>;

export function ContactPageForm({ contact, preset, prefill }: { contact: Contact | null; preset?: ContactPreset; prefill?: DraftPrefill }) {
  const router = useRouter();
  const banner = usePageBanner();
  const create = useCreateContact();
  const update = useUpdateContact();
  const [discarding, setDiscarding] = React.useState(false);
  const savedDraft = React.useRef(false);
  const form = useContactForm({
    contact,
    accountId: preset?.account_id,
    accountName: preset?.account_name,
    // Fixed when editing (a contact never changes account) or when opened from an account.
    accountLocked: !!contact || !!preset?.account_id,
    values: prefill?.values,
  });
  const { d, changes, dirty } = form;
  const pending = create.isPending || update.isPending;
  const back = contact ? { href: `/contacts/${contact.id}`, label: contact.code } : backOf(preset);

  const onError = (err: Error) => {
    if (err instanceof ApiError && err.code === "POSSIBLE_DUPLICATE") {
      form.setDuplicates(duplicatesOf(err.detail));
      banner.showWarning("Potential duplicate contacts found. Review them, then save again to create anyway.");
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    banner.showError(err instanceof ApiError ? err.message : "Could not save the contact.");
  };

  const save = (addAnother = false) => {
    // Redesign: Save / Create are never disabled for a missing required field; pressing them marks it instead.
    if (!form.markMissing()) return banner.showWarning("Please complete all required fields.");
    if (form.emailOwner) return banner.showWarning("This email already belongs to another contact.");
    if (contact) {
      update.mutate(
        { id: contact.id, ...form.body() },
        {
          onSuccess: (c) => {
            banner.showSuccess(`${c.full_name} saved.`, { persistThroughNavigation: true });
            router.push(`/contacts/${c.id}`);
          },
          onError,
        },
      );
      return;
    }
    create.mutate(
      { ...form.body(), account_id: d.account_id!, ignore_duplicates: form.duplicates.length > 0 },
      {
        onSuccess: (c) => {
          if (!savedDraft.current) prefill?.onSaved(c.id); // only the first one is the draft's
          savedDraft.current = true;
          if (addAnother) {
            banner.showSuccess(`${c.full_name} added. Add the next person at ${c.account_name}.`);
            form.resetForNext();
            return;
          }
          // Memory rule (2026-11-24): a new record opens in edit mode; replace, so Back skips the empty form.
          banner.showSuccess(`${c.code} · ${c.full_name} added.`, { persistThroughNavigation: true });
          router.replace(`/contacts/${c.id}/edit`);
        },
        onError,
      },
    );
  };
  const leaveGuard = useLeaveGuard(dirty && !pending, contact ? () => save() : undefined);

  const name = `${d.first_name} ${d.last_name}`.trim();
  const checks = [
    { key: "account_id", label: "Account", met: !!d.account_id },
    { key: "first_name", label: "First Name", met: !!d.first_name.trim() },
    { key: "last_name", label: "Last Name", met: !!d.last_name.trim() },
    { key: "email", label: "Email not used by another contact", met: !form.emailOwner },
  ];
  const done = checks.filter((c) => c.met).length;

  return (
    <main className="min-w-0 flex-1 px-4 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-[1400px]">
        {contact ? (
          <RecordBackBar code={contact.code} editing href={`/contacts/${contact.id}`} label={contact.full_name} />
        ) : (
          <div className="sticky top-14 z-20 -mx-4 border-b border-glass-line bg-glass-bar px-4 py-2.5 backdrop-blur-[var(--blur-bar)] sm:-mx-6 sm:px-6 md:top-0 lg:-mx-8 lg:px-8">
            <Link href={back.href} className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-link">
              <ChevronLeft className="size-3.5" aria-hidden />
              {back.label}
            </Link>
          </div>
        )}
        <header className="mt-1 mb-5">
          <h1 className="mb-2 flex flex-wrap items-center gap-2.5 text-4xl leading-[1.15] font-normal tracking-[-.03em] text-ink">
            {contact ? name || contact.full_name : "New contact"}
            {contact ? (
              <span className="flex translate-y-[3px] gap-2 tracking-normal">
                <ContactStatusChip status={contact.status} />
                <TitlePill className="bg-info-soft text-forecast-commit">Editing</TitlePill>
              </span>
            ) : null}
          </h1>
          <p className="text-sm text-ink-muted">
            {contact
              ? `${contact.code} · ${contact.account_name}`
              : "A contact belongs to exactly one account. Someone who moves to another organization gets a new contact there."}
          </p>
          <PageBanner />
        </header>

        <form
          aria-label={contact ? "Edit contact" : "New contact"}
          onSubmit={(e) => {
            e.preventDefault();
            if (!contact || dirty) save();
          }}
        >
          <DuplicateNotice duplicates={form.duplicates} hrefBase="/contacts" />
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
            <div className="flex min-w-0 flex-col gap-4">
              <FormSection n={1} idPrefix="ct" title="Account" note="Who they work for. Fixed once saved.">
                {form.fields.account}
                {form.fields.existing}
              </FormSection>
              <FormSection n={2} idPrefix="ct" title="Person">
                <Grid>
                  {form.fields.firstName}
                  {form.fields.lastName}
                </Grid>
                {form.fields.designation}
                {form.fields.department}
              </FormSection>
              <FormSection n={3} idPrefix="ct" title="How to reach them">
                {form.fields.email}
                <Grid>
                  {form.fields.mobile}
                  {form.fields.office}
                </Grid>
              </FormSection>
              <FormSection n={4} idPrefix="ct" title="Role at the account" note="Roles on a specific deal are set inside each opportunity's Contacts tab.">
                {form.fields.roles}
              </FormSection>
              <FormSection n={5} idPrefix="ct" title="Notes & documents">
                {form.fields.remarks}
                {contact ? (
                  <AttachmentsPanel entityType="contact" entityId={contact.id} />
                ) : (
                  <p className="text-xs text-ink-muted">Documents can be attached after the contact is saved.</p>
                )}
              </FormSection>
            </div>

            <aside aria-label="Summary" className="flex min-w-0 flex-col gap-3.5 lg:sticky lg:top-[120px]">
              <section className="flex flex-col gap-3 rounded-card border border-surface bg-tint p-5 shadow-card sm:p-6">
                <div className="text-xs text-ink-muted">Preview</div>
                <div className="flex items-center gap-3">
                  <ContactAvatar name={name || "?"} size="lg" />
                  <div className="min-w-0">
                    <div className={cn("text-xl font-semibold tracking-tight [overflow-wrap:anywhere]", name ? "text-ink" : "text-ink-muted")}>{name || "Unnamed contact"}</div>
                    <div className="text-sm text-ink-muted">{[d.designation.trim(), form.departmentLabel].filter(Boolean).join(" · ") || "No title yet"}</div>
                  </div>
                </div>
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-sm">
                  <dt className="text-ink-muted">Account</dt>
                  <dd className="text-right font-semibold text-ink">{form.account?.name ?? contact?.account_name ?? preset?.account_name ?? "—"}</dd>
                  <dt className="text-ink-muted">Role</dt>
                  <dd className="text-right font-semibold text-ink">{form.roleLabel ?? "—"}</dd>
                </dl>
              </section>
              <section aria-labelledby="ct-reqs" className="flex flex-col gap-2.5 rounded-card border border-glass-line bg-glass-card p-5 shadow-card backdrop-blur-[var(--blur-card)] sm:p-6">
                <div className="flex items-baseline justify-between">
                  <h2 id="ct-reqs" className="text-md font-semibold text-ink">{contact ? "Needed to save" : "Needed to add the contact"}</h2>
                  <span className={cn("text-xs font-bold tabular-nums", done === checks.length ? "text-success" : "text-warning")}>
                    {done}/{checks.length}
                  </span>
                </div>
                <ul className="flex flex-col gap-1.5 text-sm">
                  {checks.map((c) => (
                    <li key={c.key} className="flex items-center gap-2">
                      <span aria-hidden className={cn("flex size-4.5 flex-none items-center justify-center rounded-full", c.met ? "bg-brand text-white" : "border-2 border-field-border")}>
                        {c.met ? <Check className="size-3" strokeWidth={3} /> : null}
                      </span>
                      <span className={c.met ? "text-ink-muted" : "font-semibold text-ink"}>
                        <span className="sr-only">{c.met ? "Done: " : "Missing: "}</span>
                        {c.label}
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="text-xs text-ink-muted">A similar person at the account doesn&apos;t block saving: review them, then add anyway if it&apos;s someone else.</p>
              </section>
            </aside>
          </div>

          {contact ? (
            <StickyActionBar
              secondary={
                <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-sm">
                  <span aria-hidden className={cn("size-2 flex-none rounded-full", dirty ? "bg-forecast-best" : "bg-table-header-border")} />
                  <b className="font-semibold text-ink">{dirty ? `${changes.length} unsaved change${changes.length === 1 ? "" : "s"}` : "No changes"}</b>
                  <span className="text-ink-muted">{dirty ? changes.map((k) => CONTACT_LABELS[k]).join(" · ") : "The last saved version is shown."}</span>
                </span>
              }
            >
              <Button asChild variant="ghost">
                <Link href={`/contacts/${contact.id}`}>Cancel</Link>
              </Button>
              <GatedButton type="button" variant="outline" reason={dirty ? null : "No changes to discard."} disabled={pending} onClick={() => setDiscarding(true)}>
                Discard changes
              </GatedButton>
              <GatedButton type="submit" reason={dirty ? null : "No changes to save."} disabled={pending}>
                {pending ? <ButtonSpinner /> : null}
                Save changes
              </GatedButton>
            </StickyActionBar>
          ) : (
            <StickyActionBar
              secondary={
                <Button asChild variant="ghost">
                  <Link href={back.href}>Cancel</Link>
                </Button>
              }
            >
              <Button type="button" variant="outline" className="border-brand text-brand" disabled={pending} onClick={() => save(true)}>
                Save &amp; add another
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? <ButtonSpinner /> : null}
                {form.duplicates.length ? "Create anyway" : "Add contact"}
              </Button>
            </StickyActionBar>
          )}
        </form>

        {leaveGuard.dialog}
        <ConfirmationDialog
          open={discarding}
          onOpenChange={setDiscarding}
          title="Discard changes?"
          message={`Your ${changes.length} unsaved change${changes.length === 1 ? "" : "s"} will be lost and the saved version shown again.`}
          confirmLabel="Discard"
          onConfirm={() => {
            form.setD(form.original);
            setDiscarding(false);
          }}
        />
      </div>
    </main>
  );
}
