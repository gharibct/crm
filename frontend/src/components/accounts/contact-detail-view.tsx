"use client";

import * as React from "react";
import Link from "next/link";
import { Pencil } from "lucide-react";

import { ActivityTimeline } from "@/components/activities/activity-timeline";
import { AttachmentsPanel } from "@/components/attachments/attachments-panel";
import { StatusBadge } from "@/components/forms/status-badge";
import { HistoryPanel } from "@/components/shared/history-panel";
import { Card, InfoList, LoadingState, PageShell, ScreenState, Tabs } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { useContact } from "@/lib/api/accounts";
import { SELLING_ROLES } from "@/lib/api/auth";
import { useRole } from "@/stores/session";
import { ContactFormDrawer } from "./contact-form-drawer";

type Tab = "interactions" | "audit" | "files";

export function ContactDetailView({ id }: { id: string }) {
  const query = useContact(id);
  const role = useRole();
  const [tab, setTab] = React.useState<Tab>("interactions");
  const [editing, setEditing] = React.useState(false);
  if (query.isLoading) return <ScreenState><LoadingState /></ScreenState>;
  if (query.isError || !query.data) return <ScreenState><QueryErrorState error={query.error} onRetry={() => query.refetch()} /></ScreenState>;
  const c = query.data;
  return (
    <PageShell
      crumbs={[{ label: "Contacts", href: "/contacts" }, { label: c.full_name }]}
      title={<span className="flex items-center gap-2">{c.full_name} <StatusBadge value={c.status} size="lg" /></span>}
      subtitle={<>{c.code} · {[c.designation, c.department].filter(Boolean).join(", ")} at <Link href={`/accounts/${c.account_id}`} className="hover:underline">{c.account_name}</Link></>}
      actions={<Button variant="outline" onClick={() => setEditing(true)} disabled={!role || !SELLING_ROLES.includes(role)}><Pencil className="size-4" /> Edit</Button>}
    >
      {!c.selectable ? (
        <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
          {c.status === "Inactive" ? "Inactive contact: not offered in new transactions." : `The account is ${c.account_status}: its contacts are not offered in new transactions until it is Approved.`}
        </p>
      ) : null}
      <Card title="Contact details" className="mb-6">
        <InfoList rows={[["Business Email", c.email], ["Mobile", c.mobile], ["Office Phone", c.office_phone], ["Account-level role", c.account_role], ["Remarks", c.remarks]]} />
      </Card>
      <Tabs<Tab> tabs={[{ id: "interactions", label: "Interaction history" }, { id: "audit", label: "Audit" }, { id: "files", label: "Attachments" }]} active={tab} onChange={setTab} />
      {tab === "interactions" ? <ActivityTimeline filter={{ contact_id: c.id }} canLog={false} /> : null}
      {tab === "audit" ? <HistoryPanel entityType="contact" entityId={c.id} /> : null}
      {tab === "files" ? <Card><AttachmentsPanel entityType="contact" entityId={c.id} /></Card> : null}
      <ContactFormDrawer open={editing} contact={c} onClose={() => setEditing(false)} />
    </PageShell>
  );
}
