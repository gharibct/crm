"use client";

import * as React from "react";
import Link from "next/link";
import { Mail, MessageSquare, Pencil, Phone } from "lucide-react";

import { ActivityFormDrawer, type ActivityPreset } from "@/components/activities/activity-form-drawer";
import { StatusBadge } from "@/components/forms/status-badge";
import { GatedButton } from "@/components/forms/gated-button";
import { MainStatusBadge, SubStageBadge } from "@/components/shared/stage-badges";
import { Button } from "@/components/ui/button";
import { useAccount, type Contact } from "@/lib/api/accounts";
import { SELLING_ROLES } from "@/lib/api/auth";
import { lookupsOf, useConfig } from "@/lib/api/config";
import { useActivities } from "@/lib/api/engagement";
import { useInitiatives } from "@/lib/api/initiatives";
import { formatDayMonYear } from "@/lib/format-date";
import { useRole } from "@/stores/session";
import { departmentMismatch, foreignEmailDomain } from "./contact-hints";

// Preview panel of the Contacts register (design-ideas/customers/Contacts.dc.html, REVIEW item 20):
// quick actions, details, the account's initiatives and the person's recent interactions.

const initialsOf = (c: Pick<Contact, "first_name" | "last_name">) => `${c.first_name[0] ?? ""}${c.last_name[0] ?? ""}`.toUpperCase();

function Heading({ children }: { children: React.ReactNode }) {
  return <h3 className="mb-1.5 text-xs font-bold tracking-wide text-ink-muted uppercase">{children}</h3>;
}

function Detail({ label, value, wide }: { label: string; value: React.ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? "col-span-2" : undefined}>
      <dt className="text-xs text-ink-muted">{label}</dt>
      <dd className="mt-0.5 font-medium break-words">{value || "—"}</dd>
    </div>
  );
}

const ACTION = "h-10 w-full border-brand-border bg-brand-wash font-semibold text-brand-dark hover:bg-brand-soft";

export function ContactPreviewPanel({ contact: c, onEdit }: { contact: Contact; onEdit: () => void }) {
  const role = useRole();
  const cfg = useConfig().data;
  const account = useAccount(c.account_id).data;
  const initiatives = useInitiatives({ account_id: c.account_id }, { skip: 0, limit: 5, sort: "-updated" });
  const interactions = useActivities({ contact_id: c.id }, 0, 3);
  const [logging, setLogging] = React.useState<ActivityPreset | null>(null);

  const canSell = !!role && SELLING_ROLES.includes(role);
  const types = lookupsOf(cfg, "ACTIVITY_TYPE");
  const typeId = (pattern: RegExp) => types.find((t) => pattern.test(t.label))?.id;
  const log = (pattern: RegExp) => setLogging({ context_type: "account", account_id: c.account_id, account_name: c.account_name, contact_ids: [c.id], type_id: typeId(pattern) });
  // Same rule as the contact page: only Active people at Approved accounts can be logged against.
  const logReason = !canSell
    ? "Only sales roles log activities"
    : !c.selectable
      ? c.status === "Inactive" ? "Inactive contacts are not offered in new activities" : `The account is ${c.account_status}: activities can be logged only on Approved accounts`
      : null;

  const issues = [
    departmentMismatch(c.designation, c.department),
    (() => {
      const d = foreignEmailDomain(c.email, account?.website);
      return d ? `Email domain ${d} isn't the account website's. Check the address.` : null;
    })(),
    c.status === "Inactive" && !c.account_has_key_contact ? "Inactive key-role contact. The account needs a new one." : null,
  ].filter(Boolean) as string[];

  return (
    <aside aria-label="Contact preview" className="flex min-w-0 flex-col gap-3.5 rounded-xl border border-line bg-surface p-4 lg:sticky lg:top-4">
      <div className="flex items-center gap-3">
        <span aria-hidden className="flex size-12 flex-none items-center justify-center rounded-full bg-brand text-base font-bold text-white">{initialsOf(c)}</span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[17px] font-bold text-ink">{c.full_name}</div>
          <div className="truncate text-[13px] text-ink-muted">
            {c.designation || "No designation"} · <Link href={`/accounts/${c.account_id}`} className="text-link hover:underline">{c.account_name}</Link>
          </div>
        </div>
        <Button variant="outline" size="sm" onClick={onEdit} disabled={!canSell} title={canSell ? undefined : "Only sales roles edit contacts"}>
          <Pencil className="size-3.5" /> Edit
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {c.account_role ? <span className="rounded-full bg-brand-soft px-2 py-px text-[11px] font-bold text-brand-dark">{c.account_role}</span> : null}
        <StatusBadge value={c.status} />
        <span className="font-mono text-[11px] text-ink-muted">{c.code}</span>
      </div>

      <div className="grid grid-cols-3 gap-2">
        {c.email ? (
          <Button asChild variant="outline" className={ACTION}>
            <a href={`mailto:${c.email}`}><Mail className="size-4" /> Email</a>
          </Button>
        ) : (
          <GatedButton reason="No business email recorded" variant="outline" className={ACTION}><Mail className="size-4" /> Email</GatedButton>
        )}
        <GatedButton reason={logReason} variant="outline" className={ACTION} onClick={() => log(/call/i)}><Phone className="size-4" /> Log call</GatedButton>
        <GatedButton reason={logReason} variant="outline" className={ACTION} onClick={() => log(/meeting/i)}><MessageSquare className="size-4" /> Log meeting</GatedButton>
      </div>

      <dl className="grid grid-cols-2 gap-x-3.5 gap-y-2.5 text-sm">
        <Detail label="Business email" value={c.email} wide />
        <Detail label="Mobile" value={c.mobile ?? "Not recorded"} />
        <Detail label="Office phone" value={c.office_phone ?? "Not recorded"} />
        <Detail label="Department" value={c.department} />
        <Detail label="Account role" value={c.account_role} />
      </dl>

      {issues.length ? (
        <div role="note" className="flex flex-col gap-1 rounded-lg border border-warning-border bg-warning-wash px-2.5 py-2 text-xs text-warning">
          {issues.map((i) => <span key={i}>{i}</span>)}
        </div>
      ) : null}

      <section>
        <Heading>Initiatives at this account</Heading>
        {initiatives.isLoading ? (
          <p className="text-[13px] text-ink-muted">Loading…</p>
        ) : initiatives.isError ? (
          <p className="text-[13px] text-red-600">Could not load the initiatives.</p>
        ) : !initiatives.data?.items.length ? (
          <p className="text-[13px] text-ink-muted">None yet</p>
        ) : (
          <ul className="flex flex-col gap-1.5 text-[13px]">
            {initiatives.data.items.map((si) => (
              <li key={si.id} className="flex items-center justify-between gap-2">
                <Link href={`/initiatives/${si.id}`} className="min-w-0 truncate font-semibold text-ink hover:text-link hover:underline">{si.name}</Link>
                <span className="flex flex-none items-center gap-1">
                  {si.stage_type === "open" ? <MainStatusBadge status={si.main_status} /> : null}
                  <SubStageBadge name={si.sub_stage_name} stageType={si.stage_type} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <Heading>Last interactions</Heading>
        {interactions.isLoading ? (
          <p className="text-[13px] text-ink-muted">Loading…</p>
        ) : interactions.isError ? (
          <p className="text-[13px] text-red-600">Could not load the interactions.</p>
        ) : !interactions.data?.items.length ? (
          <p className="rounded-lg border border-dashed border-line px-3 py-2.5 text-[13px] text-ink-muted">
            No activities recorded with this person yet. Use Log call or Log meeting above.
          </p>
        ) : (
          <ul className="flex flex-col gap-1.5 text-[13px]">
            {interactions.data.items.map((a) => (
              <li key={a.id} className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 truncate"><b className="font-semibold">{a.type_label}</b> · {a.subject}</span>
                <span className="flex-none text-xs text-ink-muted">{formatDayMonYear(a.activity_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <Link href={`/contacts/${c.id}`} className="text-[13px] font-semibold text-link hover:underline">Open full profile</Link>

      <ActivityFormDrawer open={!!logging} activity={null} preset={logging ?? undefined} onClose={() => setLogging(null)} />
    </aside>
  );
}
