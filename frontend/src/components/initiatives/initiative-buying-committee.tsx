"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeft, Mail, Pencil, Phone } from "lucide-react";

import { ActivityFormDrawer, type ActivityPreset } from "@/components/activities/activity-form-drawer";
import { EmptyState } from "@/components/forms/empty-state";
import { GatedButton } from "@/components/forms/gated-button";
import { StatusBadge } from "@/components/forms/status-badge";
import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { useContacts, type Contact } from "@/lib/api/accounts";
import { useActivities } from "@/lib/api/engagement";
import { useInitiativeContacts, type Initiative, type InitiativeContact } from "@/lib/api/initiatives";
import { formatDayMonYear } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import { InitiativeContactsEditor } from "./initiative-contacts-editor";

// Contacts tab as a buying-committee chart (redesign 2026-11). Uses the existing
// initiative contact roles only: contact sentiment and buying-committee coverage
// were not approved (docs/REQUIREMENTS.md), so there is no sentiment dot and no
// coverage row. Editing (add / remove contacts, roles) reuses InitiativeContactsEditor.

// Contact roles are an Administrator-maintained list; these match the seeded wording
// (Decision Maker, Influencer, Technical Evaluator, Commercial Contact, Primary Contact).
const isDecisionMaker = (role: string) => /decision/i.test(role);
const ROLE_TONES: [RegExp, string][] = [
  [/decision/i, "bg-brand text-white"],
  [/technical/i, "bg-status-opportunity-bg text-status-opportunity-fg"],
  [/influenc/i, "bg-status-lead-bg text-status-lead-fg"],
  [/commercial|procure|finance/i, "bg-status-lost-bg text-status-lost-fg"],
  [/primary|champion/i, "bg-success-soft text-success"],
];
const roleTone = (role: string) => ROLE_TONES.find(([re]) => re.test(role))?.[1] ?? "bg-status-prospect-bg text-status-prospect-fg";

type Touch = { last: string; count: number };

export function InitiativeBuyingCommittee({
  si,
  lockReason,
  logReason,
}: {
  si: Initiative;
  // Why the contacts can't be edited (null = editable), from initiative-actions.ts.
  lockReason: string | null;
  // Why an activity can't be logged (null = available).
  logReason: string | null;
}) {
  const [editing, setEditing] = React.useState(false);
  const [logFor, setLogFor] = React.useState<string | null>(null);
  const linked = useInitiativeContacts(si.id);
  // Supporting data: phones / emails (account contacts) and interactions (this
  // initiative's activities). Cards render without them while they load or if they fail.
  const accountContacts = useContacts({ account_id: si.account_id }, 0, 200);
  const activities = useActivities({ initiative_id: si.id }, 0, 200);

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

  const preset: ActivityPreset = { context_type: "initiative", initiative_id: si.id, initiative_label: `${si.code} · ${si.name}` };

  if (editing) {
    return (
      <section aria-label="Edit contacts" className="flex flex-col gap-3.5 rounded-xl border border-line bg-surface px-5 pt-4 pb-5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <h2 className="text-[15px] font-semibold text-ink">Contacts and roles</h2>
          <Button variant="outline" size="lg" onClick={() => setEditing(false)}>
            <ArrowLeft className="size-4" /> Back to chart
          </Button>
        </div>
        <InitiativeContactsEditor si={si} editable={!lockReason} />
      </section>
    );
  }

  const rows = linked.data ?? [];
  const deciders = rows.filter((r) => (r.roles ?? []).some(isDecisionMaker));
  const others = rows.filter((r) => !deciders.includes(r));
  const cols = Math.min(Math.max(others.length, 1), 3);

  const card = (r: InitiativeContact, top: boolean) => (
    <ContactCard
      key={r.contact_id}
      row={r}
      top={top}
      detail={details.get(r.contact_id)}
      touch={touches.get(r.contact_id)}
      logReason={logReason}
      onLog={() => setLogFor(r.contact_id)}
    />
  );

  return (
    <section aria-label="Buying committee" className="flex flex-col gap-4 rounded-xl border border-line bg-surface px-5 pt-4 pb-5">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div>
          <h2 className="text-[15px] font-semibold text-ink">Buying committee</h2>
          <p className="text-xs text-ink-muted">Who decides and who else is involved, by their role in this initiative</p>
        </div>
        <GatedButton reason={lockReason} variant="outline" size="lg" className="border-brand font-semibold text-brand" onClick={() => setEditing(true)}>
          <Pencil className="size-4" /> {rows.length ? "Edit contacts & roles" : "Add contact"}
        </GatedButton>
      </div>

      {linked.isLoading ? (
        <LoadingState />
      ) : linked.isError ? (
        <QueryErrorState error={linked.error} onRetry={() => linked.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState>No contacts linked yet. Add the client people involved in this initiative and their roles.</EmptyState>
      ) : (
        <div className="flex flex-col">
          {/* Decision makers on top */}
          <div className="flex flex-col items-center">
            {deciders.length ? (
              <div className="flex w-full flex-wrap justify-center gap-3">{deciders.map((r) => card(r, true))}</div>
            ) : (
              <div className="w-full max-w-[420px] rounded-xl border border-dashed border-field-border bg-surface-subtle px-4 py-3 text-center text-sm text-ink-muted">
                No contact has the decision-maker role yet.
              </div>
            )}
            {others.length ? <div aria-hidden className="h-5.5 w-0.5 bg-field-border" /> : null}
          </div>

          {/* Everyone else, connected to the top */}
          {others.length ? (
            <div>
              {cols > 1 ? (
                <div aria-hidden className="hidden h-0.5 bg-field-border sm:block" style={{ marginInline: `${50 / cols}%` }} />
              ) : null}
              <div
                className={cn(
                  "grid gap-3",
                  cols === 1 ? "grid-cols-1" : cols === 2 ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"
                )}
              >
                {others.map((r) => (
                  <div key={r.contact_id} className="flex min-w-0 flex-col items-center">
                    <div aria-hidden className="hidden h-4.5 w-0.5 bg-field-border sm:block" />
                    {card(r, false)}
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      )}

      <div className="flex flex-wrap gap-x-4 gap-y-2 border-t border-line-soft pt-3 text-xs text-ink-muted">
        <span>Interactions count activities on this initiative that name the contact.</span>
        <span className="ml-auto">
          Contacts come from {si.account_name} ·{" "}
          <Link href={`/accounts/${si.account_id}`} className="font-semibold text-link hover:underline">
            All account contacts
          </Link>
        </span>
      </div>

      <ActivityFormDrawer
        open={!!logFor}
        activity={null}
        preset={logFor ? { ...preset, contact_ids: [logFor] } : undefined}
        onClose={() => setLogFor(null)}
      />
    </section>
  );
}

function initials(name: string) {
  const words = name.split(/\s+/).filter(Boolean);
  const last = words.length > 1 ? words[words.length - 1].split("-").pop() ?? "" : "";
  return ((words[0]?.[0] ?? "") + (last[0] ?? "")).toUpperCase();
}

function ContactCard({
  row,
  top,
  detail,
  touch,
  logReason,
  onLog,
}: {
  row: InitiativeContact;
  top: boolean;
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
    <div
      className={cn(
        "flex w-full min-w-0 flex-col gap-2.5 rounded-xl bg-surface shadow-sm",
        top ? "max-w-[420px] border-2 border-brand px-4 py-3.5" : "border border-line px-3.5 py-3"
      )}
    >
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className={cn(
            "flex flex-none items-center justify-center rounded-full font-bold",
            top ? "size-11 bg-brand text-[15px] text-white" : "size-9 bg-brand-soft text-[13px] text-brand-dark"
          )}
        >
          {initials(name)}
        </span>
        <div className="min-w-0 flex-1">
          <Link href={`/contacts/${row.contact_id}`} className={cn("font-bold text-ink hover:underline", !top && "text-[13px]")}>
            {name}
          </Link>
          <div className="truncate text-xs text-ink-muted">{row.designation || detail?.department || "No designation"}</div>
        </div>
        {inactive ? <StatusBadge value="Inactive" /> : null}
      </div>

      <div className="flex flex-wrap gap-1">
        {roles.length ? (
          roles.map((role) => (
            <span key={role} className={cn("rounded-full px-2 py-0.5 text-[11px] font-bold whitespace-nowrap", roleTone(role))}>
              {role}
            </span>
          ))
        ) : (
          <span className="rounded-full border border-dashed border-field-border px-2 py-0.5 text-[11px] font-semibold text-ink-muted">No role set</span>
        )}
      </div>

      <div className="text-xs text-ink-muted tabular-nums">
        {touch
          ? `Last interaction ${formatDayMonYear(touch.last)} · ${touch.count} ${touch.count === 1 ? "interaction" : "interactions"}`
          : "No interactions logged on this initiative"}
      </div>

      <div className="flex items-center gap-1.5">
        <IconLink href={email ? `mailto:${email}` : null} label={`Email ${name}`} reason="No email recorded for this contact.">
          <Mail className="size-3.5" />
        </IconLink>
        <IconLink href={phone ? `tel:${phone}` : null} label={`Call ${name}`} reason="No phone number recorded for this contact.">
          <Phone className="size-3.5" />
        </IconLink>
        <GatedButton
          type="button"
          variant="ghost"
          size="sm"
          className="text-link"
          reason={logReason ?? (inactive ? "Inactive contacts can't be added to new activities." : null)}
          onClick={onLog}
        >
          Log activity
        </GatedButton>
      </div>
    </div>
  );
}

/** Email / call shortcut; disabled with the reason when the contact has no address. */
function IconLink({ href, label, reason, children }: { href: string | null; label: string; reason: string; children: React.ReactNode }) {
  if (!href) {
    return (
      <GatedButton type="button" variant="outline" size="icon-sm" aria-label={label} reason={reason}>
        {children}
      </GatedButton>
    );
  }
  return (
    <Button asChild variant="outline" size="icon-sm">
      <a href={href} aria-label={label}>
        {children}
      </a>
    </Button>
  );
}
