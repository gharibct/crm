"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeft, Mail, Pencil, Phone } from "lucide-react";

import { ActivityFormDrawer, type ActivityPreset } from "@/components/activities/activity-form-drawer";
import { GatedButton } from "@/components/forms/gated-button";
import { StatusBadge } from "@/components/forms/status-badge";
import { initialsOf } from "@/components/shared/glass-kit";
import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { useContacts, type Contact } from "@/lib/api/accounts";
import { useActivities } from "@/lib/api/engagement";
import { useOpportunityContacts, useSaveOpportunityContacts, type Opportunity, type OpportunityContact } from "@/lib/api/opportunities";
import { formatDayMonYear } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import { SalesContactsEditor } from "@/components/sales/contacts-editor";

// Contacts tab as the buying committee (UX redesign `.ct` list, decision makers first). Uses the existing
// opportunity contact roles only: contact sentiment and buying-committee coverage
// were not approved (docs/REQUIREMENTS.md), so there is no sentiment dot and no
// coverage row. Editing (add / remove contacts, roles) reuses SalesContactsEditor.

// Contact roles are an Administrator-maintained list; these match the seeded wording
// (Decision Maker, Influencer, Technical Evaluator, Commercial Contact, Primary Contact).
const isDecisionMaker = (role: string) => /decision/i.test(role);
type Touch = { last: string; count: number };

export function OpportunityBuyingCommittee({
  si,
  lockReason,
  logReason,
}: {
  si: Opportunity;
  // Why the contacts can't be edited (null = editable), from opportunity-actions.ts.
  lockReason: string | null;
  // Why an activity can't be logged (null = available).
  logReason: string | null;
}) {
  const [editing, setEditing] = React.useState(false);
  const [logFor, setLogFor] = React.useState<string | null>(null);
  const linked = useOpportunityContacts(si.id);
  const saveContacts = useSaveOpportunityContacts();
  // Supporting data: phones / emails (account contacts) and interactions (this
  // opportunity's activities). Cards render without them while they load or if they fail.
  const accountContacts = useContacts({ account_id: si.account_id }, 0, 200);
  const activities = useActivities({ opportunity_id: si.id }, 0, 200);

  const details = React.useMemo(() => new Map((accountContacts.data?.items ?? []).map((c) => [c.id, c])), [accountContacts.data]);
  const touches = React.useMemo(() => {
    const m = new Map<string, Touch>();
    for (const a of activities.data?.items ?? []) {
      for (const c of a.contacts) {
        const t = m.get(c.id);
        // Activities arrive newest first, so the first one seen is the latest.
        m.set(c.id, t ? { ...t, count: t.count + 1 } : { last: a.activity_at, count: 1 });
      }
    }
    return m;
  }, [activities.data]);

  const preset: ActivityPreset = { context_type: "opportunity", opportunity_id: si.id, record_label: `${si.code} · ${si.name}` };

  if (editing) {
    return (
      <section aria-label="Edit contacts" className="flex flex-col gap-4 rounded-card border border-glass-line bg-glass-card p-5 shadow-card backdrop-blur-[var(--blur-card)] sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <h2 className="text-md font-semibold text-ink">Contacts and roles</h2>
          <Button variant="outline" className="h-8" onClick={() => setEditing(false)}>
            <ArrowLeft className="size-4" /> Back to chart
          </Button>
        </div>
        <SalesContactsEditor owner={si} editable={!lockReason} current={linked} save={saveContacts} />
      </section>
    );
  }

  const rows = [...(linked.data ?? [])].sort(
    (a, b) => Number((b.roles ?? []).some(isDecisionMaker)) - Number((a.roles ?? []).some(isDecisionMaker)),
  );

  return (
    <section aria-label="Buying committee" className="rounded-card border border-glass-line bg-glass-card p-5 shadow-card backdrop-blur-[var(--blur-card)] sm:p-6">
      <div className="mb-4 flex flex-wrap items-start gap-3">
        <div className="min-w-0">
          <h2 className="text-md font-semibold text-ink">Buying committee</h2>
          <p className="mt-1 text-xs text-ink-muted">Who decides and who else is involved, by their role in this opportunity</p>
        </div>
        <GatedButton reason={lockReason} variant="outline" className="ml-auto h-8" onClick={() => setEditing(true)}>
          <Pencil className="size-3.5" /> {rows.length ? "Edit contacts & roles" : "Add contact"}
        </GatedButton>
      </div>

      {linked.isLoading ? (
        <LoadingState />
      ) : linked.isError ? (
        <QueryErrorState error={linked.error} onRetry={() => linked.refetch()} />
      ) : rows.length === 0 ? (
        <div className="px-3 py-9 text-center text-sm text-ink-muted">
          <b className="mb-1 block font-medium text-ink-body">No contacts yet</b>
          Add the client people involved in this opportunity and their roles.
        </div>
      ) : (
        <>
          {!rows.some((r) => (r.roles ?? []).some(isDecisionMaker)) ? (
            <p className="mb-3 rounded-control bg-warning-wash px-3 py-2 text-xs text-warning">No contact has the decision-maker role yet.</p>
          ) : null}
          <ul>
            {rows.map((r) => (
              <ContactRow
                key={r.contact_id}
                row={r}
                detail={details.get(r.contact_id)}
                touch={touches.get(r.contact_id)}
                logReason={logReason}
                onLog={() => setLogFor(r.contact_id)}
              />
            ))}
          </ul>
        </>
      )}

      <p className="mt-3.5 border-t border-line pt-3 text-xs text-ink-muted">
        Interactions count activities on this opportunity that name the contact. Contacts come from {si.account_name} ·{" "}
        <Link href={`/accounts/${si.account_id}`} className="text-link hover:underline">
          All account contacts
        </Link>
      </p>

      <ActivityFormDrawer
        open={!!logFor}
        activity={null}
        preset={logFor ? { ...preset, contact_ids: [logFor] } : undefined}
        onClose={() => setLogFor(null)}
      />
    </section>
  );
}

/** One person on the committee (redesign `.ct`): avatar, name with role pills, title and last interaction;
 *  call / email shortcuts and Log activity on the right. */
function ContactRow({
  row,
  detail,
  touch,
  logReason,
  onLog,
}: {
  row: OpportunityContact;
  detail?: Contact;
  touch?: Touch;
  logReason: string | null;
  onLog: () => void;
}) {
  const name = row.contact_name ?? detail?.full_name ?? "";
  const phone = detail?.mobile || detail?.office_phone || null;
  const email = row.email ?? detail?.email ?? null;
  const roles = row.roles ?? [];
  const inactive = row.status === "Inactive";

  return (
    <li className="grid grid-cols-[40px_minmax(0,1fr)] items-center gap-3.5 border-t border-line py-3.5 first:border-t-0 first:pt-0 sm:grid-cols-[40px_minmax(0,1fr)_auto]">
      <span aria-hidden className="inline-grid size-9 place-items-center rounded-full bg-brand-soft text-xs font-semibold text-brand">
        {initialsOf(name)}
      </span>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Link href={`/contacts/${row.contact_id}`} className="text-sm font-medium text-ink hover:underline">
            {name}
          </Link>
          {roles.length ? (
            roles.map((role) => (
              <span
                key={role}
                className={cn(
                  "inline-flex h-5 items-center rounded-sm px-[7px] text-2xs font-semibold",
                  isDecisionMaker(role) ? "bg-info-soft text-forecast-commit" : "bg-brand-wash text-ink-muted",
                )}
              >
                {role}
              </span>
            ))
          ) : (
            <span className="inline-flex h-5 items-center rounded-sm border border-dashed border-field-border px-[7px] text-2xs text-ink-muted">No role set</span>
          )}
          {inactive ? <StatusBadge value="Inactive" /> : null}
        </div>
        <small className="mt-0.5 block text-xs text-ink-muted">{row.designation || detail?.department || "No designation"}</small>
        <small className="mt-0.5 block text-xs text-ink-muted tabular-nums">
          {touch
            ? `Last interaction ${formatDayMonYear(touch.last)} · ${touch.count} ${touch.count === 1 ? "interaction" : "interactions"}`
            : "No interactions yet"}
        </small>
      </div>
      <div className="col-span-2 flex gap-2 sm:col-span-1">
        <IconLink href={phone ? `tel:${phone}` : null} label={`Call ${name}`} reason="No phone number recorded for this contact.">
          <Phone className="size-4" />
        </IconLink>
        <IconLink href={email ? `mailto:${email}` : null} label={`Email ${name}`} reason="No email recorded for this contact.">
          <Mail className="size-4" />
        </IconLink>
        <GatedButton type="button" variant="outline" reason={logReason ?? (inactive ? "Inactive contacts can't be added to new activities." : null)} onClick={onLog}>
          Log activity
        </GatedButton>
      </div>
    </li>
  );
}

/** Email / call shortcut; disabled with the reason when the contact has no address. */
function IconLink({ href, label, reason, children }: { href: string | null; label: string; reason: string; children: React.ReactNode }) {
  if (!href) {
    return (
      <GatedButton type="button" variant="outline" size="icon-lg" aria-label={label} reason={reason}>
        {children}
      </GatedButton>
    );
  }
  return (
    <Button asChild variant="outline" size="icon-lg">
      <a href={href} aria-label={label}>
        {children}
      </a>
    </Button>
  );
}
