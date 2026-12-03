"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Mail, Pencil, Phone } from "lucide-react";

import { ActivityTimelineCards } from "@/components/activities/activity-timeline-cards";
import { AttachmentsPanel } from "@/components/attachments/attachments-panel";
import { GatedButton } from "@/components/forms/gated-button";
import { RecordBackBar, RecordHeader, RecordNotice } from "@/components/opportunities/record-parts";
import { HistoryPanel } from "@/components/shared/history-panel";
import { InfoList, LoadingState, ScreenState, Tabs } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { MainStatusBadge, SubStageBadge } from "@/components/shared/stage-badges";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { LeadMiniList } from "@/components/leads/lead-mini-list";
import { UNAPPROVED_STATUSES, useAccount, useContact, useContactLeads, useContactOpportunities, type Contact } from "@/lib/api/accounts";
import { lookupsOf, useConfig } from "@/lib/api/config";
import { formatDayMonYear } from "@/lib/format-date";
import { AccountMoreMenu } from "./account-more-menu";
import { InfoCard } from "./account-overview";
import { departmentMismatch, foreignEmailDomain } from "./contact-hints";
import { ContactStatusChip, RoleChip } from "./contact-parts";
import { ContactStatusBar } from "./contact-status-bar";

// /contacts/[id] (decision 2026-11-24, aligned with the account record): back bar, header with Email / Call / Edit and
// a ⋯ menu with the change history; tabs Overview (the edit page's sections, read-only), Interactions, Sales
// opportunities and Attachments, no side panel; the bottom bar marks the contact inactive or reactivates it.
// Interactions and opportunities need an Approved account, so those tabs are hidden until the account is approved.

type Tab = "overview" | "interactions" | "opportunities" | "files";

export function ContactDetailView({ id }: { id: string }) {
  const query = useContact(id);
  if (query.isLoading) return <ScreenState><LoadingState /></ScreenState>;
  if (query.isError || !query.data) return <ScreenState><QueryErrorState error={query.error} onRetry={() => query.refetch()} /></ScreenState>;
  return <Detail c={query.data} />;
}

function Detail({ c }: { c: Contact }) {
  const router = useRouter();
  const cfg = useConfig().data;
  const account = useAccount(c.account_id).data;
  const [tab, setTab] = React.useState<Tab>("overview");
  const [historyOpen, setHistoryOpen] = React.useState(false);
  const isKey = lookupsOf(cfg, "CONTACT_ROLE").some((r) => r.is_key_role && r.label === c.account_role);
  const phone = c.mobile || c.office_phone;
  const neverApproved = !!c.account_status && UNAPPROVED_STATUSES.includes(c.account_status);
  // Same rule as everywhere: only Active people at Approved accounts can be logged against.
  const logReason = !c.selectable
    ? c.status === "Inactive"
      ? "Inactive contacts are not offered in new activities"
      : `The account is ${c.account_status}: activities can be logged only on Approved accounts`
    : null;
  const editReason = c.can_edit ? null : "Only the account's owner, their manager or sales leadership can edit its contacts";

  return (
    <main className="min-w-0 flex-1 px-4 pb-10 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-[1400px]">
        <RecordBackBar code={c.code} href="/contacts" label="Contacts" />
        <RecordHeader
          title={c.full_name}
          pills={
            <>
              <ContactStatusChip status={c.status} />
              {c.account_role ? <RoleChip role={c.account_role} keyRole={isKey} /> : null}
            </>
          }
          meta={
            <>
              <span>{[c.designation, c.department].filter(Boolean).join(" · ") || "No designation"}</span>
              <Link href={`/accounts/${c.account_id}`} className="font-medium text-link hover:underline">
                {c.account_name}
              </Link>
              <span>{c.code}</span>
            </>
          }
          actions={
            <>
              {c.email ? (
                <Button asChild variant="outline">
                  <a href={`mailto:${c.email}`}>
                    <Mail className="size-4" /> Email
                  </a>
                </Button>
              ) : (
                <GatedButton variant="outline" reason="No business email recorded">
                  <Mail className="size-4" /> Email
                </GatedButton>
              )}
              {phone ? (
                <Button asChild variant="outline">
                  <a href={`tel:${phone}`}>
                    <Phone className="size-4" /> Call
                  </a>
                </Button>
              ) : (
                <GatedButton variant="outline" reason="No phone number recorded">
                  <Phone className="size-4" /> Call
                </GatedButton>
              )}
              <GatedButton reason={editReason} onClick={() => router.push(`/contacts/${c.id}/edit`)}>
                <Pencil className="size-4" /> Edit
              </GatedButton>
              <AccountMoreMenu onShowHistory={() => setHistoryOpen(true)} />
            </>
          }
        />

        {!c.selectable ? (
          <RecordNotice>
            {c.status === "Inactive"
              ? "Inactive contact: not offered in new transactions. The history stays here."
              : `The account is ${c.account_status}: its contacts are not offered in new transactions until it is Approved.`}
          </RecordNotice>
        ) : null}

        <div className="flex min-w-0 flex-col gap-4">
          <Tabs<Tab>
            variant="pill"
            tabs={[
              { id: "overview", label: "Overview" },
              ...(neverApproved ? [] : [{ id: "interactions" as const, label: "Interactions" }, { id: "opportunities" as const, label: "Sales opportunities" }]),
              { id: "files", label: "Attachments" },
            ]}
            active={tab}
            onChange={setTab}
          />
          {tab === "overview" ? <ContactOverview c={c} website={account?.website} /> : null}
          {tab === "interactions" ? (
            <ActivityTimelineCards
              filter={{ contact_id: c.id }}
              // Logged against the contact's account with the contact already ticked.
              preset={{ context_type: "account", account_id: c.account_id, account_name: c.account_name, contact_ids: [c.id] }}
              logReason={logReason}
              description="Activities that name this person, at their account and its opportunities"
            />
          ) : null}
          {tab === "opportunities" ? (
            <>
              <ContactOpportunities id={c.id} />
              <ContactLeads id={c.id} />
            </>
          ) : null}
          {tab === "files" ? <AttachmentsPanel variant="full" entityType="contact" entityId={c.id} description="Business cards, NDAs and other documents about this person" /> : null}
        </div>
        <ContactStatusBar contact={c} />
      </div>

      <Sheet open={historyOpen} onOpenChange={setHistoryOpen}>
        <SheetContent className="lg:w-[44%]">
          <SheetHeader>
            <SheetTitle>Change history</SheetTitle>
            <SheetDescription>
              {c.code} · {c.full_name}: who changed what, and when.
            </SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">{historyOpen ? <HistoryPanel entityType="contact" entityId={c.id} /> : null}</div>
        </SheetContent>
      </Sheet>
    </main>
  );
}

/** The edit page's sections as read-only cards, plus the advisory data-quality notes. */
function ContactOverview({ c, website }: { c: Contact; website: string | null | undefined }) {
  const notes = [
    departmentMismatch(c.designation, c.department),
    (() => {
      const d = foreignEmailDomain(c.email, website);
      return d ? `Email domain ${d} isn't the account website's. Check the address.` : null;
    })(),
  ].filter(Boolean) as string[];
  return (
    <div className="flex flex-col gap-3.5">
      {notes.length ? (
        <p role="note" className="flex flex-col gap-1 rounded-tile border border-warning-border bg-warning-soft px-4 py-3 text-sm text-warning">
          {notes.map((n) => (
            <span key={n}>{n}</span>
          ))}
        </p>
      ) : null}
      <div className="grid gap-3.5 xl:grid-cols-2">
        <InfoCard title="Account">
          <InfoList
            rows={[
              ["Account", <Link key="a" href={`/accounts/${c.account_id}`} className="text-link hover:underline">{c.account_name}</Link>],
              ["Account status", c.account_status],
              ["Contact code", c.code],
              ["Added", formatDayMonYear(c.created_at)],
            ]}
          />
        </InfoCard>
        <InfoCard title="Person">
          <InfoList
            rows={[
              ["First Name", c.first_name],
              ["Last Name", c.last_name],
              ["Designation / Job Title", c.designation],
              ["Department", c.department],
            ]}
          />
        </InfoCard>
        <InfoCard title="How to reach them">
          <InfoList
            rows={[
              ["Business Email", c.email ? <a key="e" href={`mailto:${c.email}`} className="text-link hover:underline [overflow-wrap:anywhere]">{c.email}</a> : null],
              ["Mobile Number", c.mobile],
              ["Office Phone", c.office_phone],
            ]}
          />
        </InfoCard>
        <InfoCard title="Role at the account" note="Roles on a specific deal are set inside each opportunity's Contacts tab.">
          <InfoList rows={[["Account-level role", c.account_role], ["Contact status", c.status]]} />
        </InfoCard>
        <InfoCard title="Notes">
          <InfoList rows={[["Remarks", c.remarks ? <span key="r" className="whitespace-pre-line">{c.remarks}</span> : null]]} />
        </InfoCard>
      </div>
    </div>
  );
}

/** The leads this person is linked to (only those the viewer may see). */
function ContactLeads({ id }: { id: string }) {
  const q = useContactLeads(id);
  return (
    <section aria-label="Leads" className="rounded-card border border-glass-line bg-glass-card p-5 shadow-card backdrop-blur-[var(--blur-card)] sm:p-6">
      <h2 className="mb-3.5 text-md font-semibold text-ink">Leads</h2>
      {q.isLoading ? (
        <LoadingState />
      ) : q.isError ? (
        <QueryErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data?.length ? (
        <p className="text-sm text-ink-muted">Not linked to any lead you can see.</p>
      ) : (
        <LeadMiniList items={q.data} />
      )}
    </section>
  );
}

/** Review C3: the opportunities this person is involved in (only those the viewer may see). */
function ContactOpportunities({ id }: { id: string }) {
  const q = useContactOpportunities(id);
  return (
    <section aria-label="Sales opportunities" className="rounded-card border border-glass-line bg-glass-card p-5 shadow-card backdrop-blur-[var(--blur-card)] sm:p-6">
      <h2 className="mb-3.5 text-md font-semibold text-ink">Sales opportunities</h2>
      {q.isLoading ? (
        <LoadingState />
      ) : q.isError ? (
        <QueryErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data?.length ? (
        <p className="text-sm text-ink-muted">Not linked to any opportunity you can see.</p>
      ) : (
        <ul>
          {q.data.map((si) => (
            <li key={si.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line py-2.5 first:border-t-0 first:pt-0">
              <Link href={`/opportunities/${si.id}`} className="min-w-0 flex-1 truncate text-sm font-medium text-ink hover:text-link hover:underline" title={si.name}>
                {si.name}
              </Link>
              {si.stage_type === "open" ? <MainStatusBadge status="Opportunity" /> : null}
              <SubStageBadge name={si.stage_type === "open" ? si.sub_stage_name : si.stage_type === "won" ? "Closed won" : "Closed lost"} stageType={si.stage_type} />
              <span className="text-xs text-ink-muted">{si.owner_name}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
