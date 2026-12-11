"use client";

import * as React from "react";
import Link from "next/link";
import { Check, Plus } from "lucide-react";

import { EmptyState } from "@/components/forms/empty-state";
import { SectionEditButton, useSectionEdit, type SectionEdit } from "@/components/forms/section-edit";
import { InfoList, LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { useContacts, type Account, type Contact } from "@/lib/api/accounts";
import { lookupsOf, useConfig } from "@/lib/api/config";
import { useSalesStructure } from "@/lib/api/sales-structure";
import { formatDayMonYear } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import { AccountPageForm, type AccountSection } from "./account-page-form";

// The Overview tab (user decision 2026-11-24, replaces review item 11's previews): the account's details as
// read-only cards mirroring the edit page's sections, then People we know here with key-role coverage.

function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="overflow-hidden rounded-card border border-glass-line bg-glass-card shadow-card backdrop-blur-[var(--blur-card)]">
      <div className="flex items-baseline justify-between gap-2.5 px-5 pt-3.5 pb-2">
        <h2 className="text-md font-semibold text-ink">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function LinkButton({ onClick, children, disabled }: { onClick: () => void; children: React.ReactNode; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className="text-sm font-semibold text-link hover:underline disabled:text-ink-muted disabled:no-underline">
      {children}
    </button>
  );
}

const initials = (c: Contact) => `${c.first_name[0] ?? ""}${c.last_name[0] ?? ""}`.toUpperCase();

function People({ account, canAddContact, onAddContact }: { account: Account; canAddContact: boolean; onAddContact: () => void }) {
  const cfg = useConfig().data;
  const contacts = useContacts({ account_id: account.id }, 0, 100);
  const active = (contacts.data?.items ?? []).filter((c) => c.status === "Active");
  const inactive = (contacts.data?.total ?? 0) - active.length;
  const keyRoles = lookupsOf(cfg, "CONTACT_ROLE").filter((r) => r.is_key_role);
  const held = new Set(active.map((c) => c.account_role_id).filter(Boolean));

  return (
    <Section title="People we know here" action={<LinkButton onClick={onAddContact} disabled={!canAddContact}>+ Add contact</LinkButton>}>
      <div className="px-5 pb-4">
        {contacts.isLoading ? (
          <LoadingState />
        ) : contacts.isError ? (
          <QueryErrorState error={contacts.error} onRetry={() => contacts.refetch()} />
        ) : active.length === 0 ? (
          <EmptyState>No active contacts yet.</EmptyState>
        ) : (
          <div className="grid gap-2.5 sm:grid-cols-2">
            {active.map((c, i) => (
              <Link key={c.id} href={`/contacts/${c.id}`} className="flex items-center gap-2.5 rounded-lg border border-line px-3 py-2.5 hover:border-brand-border">
                <span
                  aria-hidden
                  className={cn("flex size-9 flex-none items-center justify-center rounded-full text-sm font-bold", i === 0 ? "bg-brand text-white" : "bg-brand-soft text-brand-dark")}
                >
                  {initials(c)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold text-ink">{c.full_name}</span>
                  <span className="block truncate text-xs text-ink-muted">{c.designation || "No designation"}</span>
                </span>
                {c.account_role ? (
                  <span className="flex-none rounded-full bg-brand-soft px-2 py-px text-2xs font-bold text-brand-dark">{c.account_role}</span>
                ) : null}
              </Link>
            ))}
          </div>
        )}
        {keyRoles.length && contacts.data ? (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-xs">
            <span className="font-semibold text-ink-muted">Roles covered</span>
            {keyRoles.map((r) =>
              held.has(r.id) ? (
                <span key={r.id} className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-2 py-0.5 font-semibold text-brand-dark">
                  <Check className="size-3" aria-hidden /> {r.label}
                </span>
              ) : (
                <button
                  key={r.id}
                  type="button"
                  onClick={onAddContact}
                  disabled={!canAddContact}
                  title={`No active contact holds ${r.label}`}
                  className="inline-flex items-center gap-1 rounded-full border border-dashed border-warning-border bg-warning-wash px-2 py-0.5 font-semibold text-warning disabled:cursor-default"
                >
                  <Plus className="size-3" aria-hidden /> {r.label}
                </button>
              )
            )}
          </div>
        ) : null}
        {inactive > 0 ? <p className="mt-2 text-xs text-ink-muted">{inactive} inactive {inactive === 1 ? "contact" : "contacts"} in the Contacts tab.</p> : null}
      </div>
    </Section>
  );
}

const ASSIGNERS = "an account approver of its region";

/** A read-only card mirroring one section of the account edit page. */
export function InfoCard({ title, note, edit, children }: { title: string; note?: string; edit?: SectionEdit; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="rounded-card border border-glass-line bg-glass-card px-5 py-4 shadow-card backdrop-blur-[var(--blur-card)]">
      <div className="flex items-start justify-between gap-2">
        <h2 className="text-md font-semibold text-ink">{title}</h2>
        {edit ? <SectionEditButton edit={edit} /> : null}
      </div>
      {note ? <p className="mt-0.5 text-xs text-ink-muted">{note}</p> : null}
      <div className="mt-3">{children}</div>
    </section>
  );
}

/** The edit page's sections (Organisation, Location, Contact details, Ownership, Set by assigning roles, Notes; the legacy
 *  "Customer since" date is loaded by scripts and not shown) as
 *  read-only content, so the details are read here without opening Edit (user decision 2026-11-24). */
// Each card has its own pencil (inline section editing, user decision 2026-12-03); the header has no Edit button (user decision 2026-12-03); the Edit page route stays for later.
// The pencil follows the Edit page's rules: the account's edit reason (waiting for approval, not the owner's branch);
// ownership and the Strategic flag are an approver's; once approved, the Organisation fields are too.
function AccountInformation({ a, editReason }: { a: Account; editReason: string | null }) {
  const privileged = a.can_approve; // the region's account approvers (decision 2026-12-11)
  const sections = useSectionEdit<AccountSection>();
  const approvedLocked = !privileged && (a.account_status === "Approved" || a.account_status === "Inactive");
  const approverOnly = `Only ${ASSIGNERS} changes this.`;
  const own: Partial<Record<AccountSection, string | null>> = {
    organisation: approvedLocked ? `Approved account: only ${ASSIGNERS} changes these.` : null,
    ownership: privileged ? null : `Only ${ASSIGNERS} transfers ownership.`,
    strategic: privileged ? null : approverOnly,
  };
  const edit = (key: AccountSection, title: string): SectionEdit => ({
    label: `Edit ${title}`,
    reason: editReason ?? sections.blocked(key) ?? own[key] ?? null,
    onEdit: () => sections.start(key),
  });
  const editing = (key: AccountSection, title: string, card: React.ReactNode) =>
    sections.editing === key ? (
      // Full width while editing: the form needs two fields per row.
      <div className="xl:col-span-2">
        <SectionEditor a={a} section={key} title={title} onDone={sections.done} />
      </div>
    ) : (
      card
    );
  const website = a.website ? (
    <a href={a.website} target="_blank" rel="noreferrer" className="text-link hover:underline [overflow-wrap:anywhere]">
      {a.website.replace(/^https?:\/\//, "")}
    </a>
  ) : null;
  return (
    <div className="grid gap-3.5 xl:grid-cols-2">
      {editing("organisation", "Organisation", <InfoCard title="Organisation" edit={edit("organisation", "Organisation")}>
        <InfoList
          rows={[
            ["Account Type", a.account_type],
            ["Industry / Vertical", a.vertical_name],
            [
              "Parent Account",
              a.parent_account_id ? (
                <Link key="p" href={`/accounts/${a.parent_account_id}`} className="text-link hover:underline">
                  {a.parent_account_name}
                </Link>
              ) : null,
            ],
            ["Account Code", a.code],
          ]}
        />
      </InfoCard>)}
      {editing("location", "Location", <InfoCard title="Location" edit={edit("location", "Location")}>
        <InfoList
          rows={[
            ["Geography", a.geography_name],
            ["Region", a.region_name],
            ["HQ city", a.hq],
            ["Account Currency", a.currency],
          ]}
        />
      </InfoCard>)}
      {editing("contact", "Contact details", <InfoCard title="Contact details" edit={edit("contact", "Contact details")}>
        <InfoList
          rows={[
            ["Phone", a.phone],
            ["Website", website],
            ["Billing Address", a.billing_address ? <span key="b" className="whitespace-pre-line">{a.billing_address}</span> : null],
          ]}
        />
      </InfoCard>)}
      {editing("ownership", "Ownership", <InfoCard title="Ownership" edit={edit("ownership", "Ownership")}>
        <InfoList
          rows={[
            ["Account Owner", a.owner_name],
            ["Engagement", a.engagement_status],
            [
              "Last interaction",
              // Decision D6 / A9: derived from activities; the screen says what counts.
              <span key="li" title="Customer interactions dated today or earlier; internal meetings and planned activities don't count">
                {a.last_interaction_date ? formatDayMonYear(a.last_interaction_date) : "None logged"}
              </span>,
            ],
            ["Created", formatDayMonYear(a.created_at)],
          ]}
        />
      </InfoCard>)}
      {editing("strategic", `Set by ${ASSIGNERS}`, <InfoCard title={`Set by ${ASSIGNERS}`} edit={edit("strategic", `Set by ${ASSIGNERS}`)}>
        <InfoList
          rows={[
            ["Strategic Account", a.is_strategic ? "Strategic" : "No"],
          ]}
        />
      </InfoCard>)}
      {editing("notes", "Notes", <InfoCard title="Notes" edit={edit("notes", "Notes")}>
        <InfoList rows={[["Description / Remarks", a.description ? <span key="d" className="whitespace-pre-line">{a.description}</span> : null]]} />
      </InfoCard>)}
    </div>
  );
}

/** Overview tab: the account's details (as on the edit page, read-only), then the people we know with key-role
 *  coverage. Opportunities and orders have their own tabs (and totals in the summary strip), so they aren't
 *  previewed here. */
/** One card in edit mode: the Edit page's form, limited to this card's fields. */
function SectionEditor({ a, section, title, onDone }: { a: Account; section: AccountSection; title: string; onDone: () => void }) {
  const config = useConfig();
  const structure = useSalesStructure();
  if (config.isLoading || structure.isLoading) return <LoadingState />;
  if (!config.data || !structure.data) {
    const failed = config.isError ? config : structure;
    return <QueryErrorState error={failed.error} onRetry={() => failed.refetch()} />;
  }
  return <AccountPageForm cfg={config.data} structure={structure.data} account={a} section={{ key: section, title, onDone }} />;
}

export function AccountOverview({
  account,
  editReason,
  canAddContact,
  onAddContact,
}: {
  account: Account;
  editReason: string | null;
  canAddContact: boolean;
  onAddContact: () => void;
}) {
  return (
    <div className="flex flex-col gap-3.5">
      <AccountInformation a={account} editReason={editReason} />
      <People account={account} canAddContact={canAddContact} onAddContact={onAddContact} />
    </div>
  );
}
