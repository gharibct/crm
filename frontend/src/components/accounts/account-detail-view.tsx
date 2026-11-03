"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Pencil, Plus, Trash2 } from "lucide-react";

import { RecordActivities } from "@/components/activities/activity-timeline";
import { AttachmentsPanel } from "@/components/attachments/attachments-panel";
import { ConfirmationDialog } from "@/components/forms/confirmation-dialog";
import { EmptyState } from "@/components/forms/empty-state";
import { RegisterTable, type RegisterColumn } from "@/components/forms/register-table";
import { StatusBadge } from "@/components/forms/status-badge";
import { Card, InfoList, KpiRow, KpiTile, LoadingState, PageShell, ScreenState, StageBadge, Tabs } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { RecordTasks } from "@/components/tasks/task-list";
import { Button } from "@/components/ui/button";
import { useAccount, useContact, useContacts, useDeleteAccount, useDeleteContact, type Contact } from "@/lib/api/accounts";
import { ApiError } from "@/lib/api/client";
import { useConfig } from "@/lib/api/config";
import { useInterests } from "@/lib/api/leads";
import { opportunitiesHref, useOpportunities } from "@/lib/api/opportunities";
import { formatDayMonYear } from "@/lib/format-date";
import { formatMoney } from "@/lib/money";
import { usePageBanner } from "@/stores/page-banner";
import { useRole } from "@/stores/session";
import { AccountFormDrawer } from "./account-form-drawer";
import { ContactFormDrawer } from "./contact-form-drawer";

type Tab = "overview" | "opportunities" | "contacts" | "interests" | "timeline" | "tasks" | "files";

export function AccountDetailView({ id }: { id: string }) {
  const router = useRouter();
  const role = useRole();
  const config = useConfig();
  const currency = config.data?.settings.base_currency ?? "INR";
  const account = useAccount(id);
  const [tab, setTab] = React.useState<Tab>("overview");
  const [editing, setEditing] = React.useState(false);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const remove = useDeleteAccount();
  const banner = usePageBanner();

  if (account.isError)
    return (
      <ScreenState>
        <QueryErrorState error={account.error} onRetry={() => account.refetch()} />
      </ScreenState>
    );
  if (account.isPending)
    return (
      <ScreenState>
        <LoadingState />
      </ScreenState>
    );
  const a = account.data;

  return (
    <PageShell
      crumbs={[{ label: "Home", href: "/dashboard" }, { label: "Accounts", href: "/accounts" }, { label: a.name }]}
      title={a.name}
      subtitle={[a.industry, a.geography, a.city].filter(Boolean).join(" · ") || undefined}
      actions={
        <>
          <Button variant="outline" onClick={() => setEditing(true)}>
            <Pencil className="size-4" /> Edit
          </Button>
          {role === "ADMIN" ? (
            <Button variant="destructive" onClick={() => setConfirmDelete(true)}>
              <Trash2 className="size-4" /> Delete
            </Button>
          ) : null}
          <Button asChild>
            <Link href={`/opportunities?create=1&account=${a.id}&name=${encodeURIComponent(`${a.name} – `)}`}>
              <Plus className="size-4" /> New opportunity
            </Link>
          </Button>
        </>
      }
    >
      <KpiRow>
        <KpiTile tone="blue" label="Open pipeline" value={formatMoney(a.open_pipeline, currency)} onClick={() => router.push(opportunitiesHref({ account_id: a.id, status: "open", dims: {} }))} />
        <KpiTile tone="violet" label="Open deals" value={a.open_opportunity_count} onClick={() => setTab("opportunities")} />
        <KpiTile tone="slate" label="Contacts" value={a.contact_count} onClick={() => setTab("contacts")} />
        <KpiTile tone="slate" label="Owner" value={<span className="text-base">{a.owner_name}</span>} />
      </KpiRow>
      <Tabs<Tab>
        tabs={[
          { id: "overview", label: "Overview" },
          { id: "opportunities", label: "Opportunities" },
          { id: "contacts", label: "Contacts", count: a.contact_count },
          { id: "interests", label: "Sales interests" },
          { id: "timeline", label: "Activity timeline" },
          { id: "tasks", label: "Tasks" },
          { id: "files", label: "Attachments" },
        ]}
        active={tab}
        onChange={setTab}
      />
      {tab === "overview" ? (
        <Card title="Details">
          <InfoList
            rows={[
              ["Industry", a.industry],
              ["Geography", a.geography],
              ["City", a.city],
              ["Owner", a.owner_name],
              ["Email", a.email],
              ["Phone", a.phone],
              ["Remarks", a.remarks],
              ["Created", formatDayMonYear(a.created_at)],
            ]}
          />
        </Card>
      ) : null}
      {tab === "opportunities" ? <AccountOpportunities accountId={a.id} currency={currency} /> : null}
      {tab === "contacts" ? <AccountContacts accountId={a.id} /> : null}
      {tab === "interests" ? <AccountInterests accountId={a.id} /> : null}
      {tab === "timeline" ? (
        <RecordActivities
          title="Consolidated activity timeline"
          query={{ accountId: a.id }}
          readOnly
          showContext
        />
      ) : null}
      {tab === "tasks" ? <RecordTasks contextType="account" contextId={a.id} label={a.name} /> : null}
      {tab === "files" ? (
        <Card>
          <AttachmentsPanel entityType="account" entityId={a.id} />
        </Card>
      ) : null}
      {tab === "timeline" ? (
        <div className="mt-4">
          <RecordActivities title="Log against the account itself" query={{ contextType: "account", contextId: a.id }} preset={{ contextType: "account", contextId: a.id, label: a.name }} />
        </div>
      ) : null}

      <AccountFormDrawer open={editing} account={a} onClose={() => setEditing(false)} />
      <ConfirmationDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete account?"
        message="Only accounts with no contacts, deals, interests, converted leads or activities can be deleted."
        confirmLabel="Delete"
        confirmVariant="destructive"
        onConfirm={() =>
          remove.mutate(a.id, {
            onSuccess: () => {
              banner.showSuccess(`${a.name} deleted.`, { persistThroughNavigation: true });
              router.push("/accounts");
            },
            onError: (err) => banner.showError(err instanceof ApiError ? err.message : "Could not delete the account."),
          })
        }
      />
    </PageShell>
  );
}

function AccountOpportunities({ accountId, currency }: { accountId: string; currency: string }) {
  const router = useRouter();
  const list = useOpportunities({ account_id: accountId, dims: {} }, { skip: 0, limit: 100, sort: "-created" });
  if (list.isError) return <QueryErrorState error={list.error} onRetry={() => list.refetch()} />;
  if (list.isPending) return <LoadingState />;
  if (!list.data.total) return <EmptyState>No opportunities you can see on this account.</EmptyState>;
  return (
    <Card bodyClassName="p-0">
      <ul className="divide-y divide-slate-100">
        {list.data.items.map((o) => (
          <li key={o.id}>
            <button type="button" onClick={() => router.push(`/opportunities/${o.id}`)} className="flex w-full items-center gap-3 px-5 py-3 text-left hover:bg-slate-50">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold text-slate-800">{o.name}</span>
                <span className="block text-xs text-slate-500">
                  {o.code} · {o.owner_name}
                </span>
              </span>
              <StageBadge name={o.stage_name} color={o.stage_color} />
              <span className="w-28 text-right font-semibold tabular-nums">{formatMoney(o.value_base, currency)}</span>
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function AccountContacts({ accountId }: { accountId: string }) {
  const [drawer, setDrawer] = React.useState<{ open: boolean; contact: Contact | null }>({ open: false, contact: null });
  const list = useContacts({ accountId, skip: 0, limit: 200 });
  const columns: RegisterColumn<Contact>[] = [
    { key: "name", label: "Name" },
    { key: "designation", label: "Designation" },
    { key: "email", label: "Email" },
    { key: "phone", label: "Phone" },
  ];
  return (
    <Card
      title="Contacts"
      actions={
        <Button size="sm" onClick={() => setDrawer({ open: true, contact: null })}>
          <Plus className="size-3.5" /> Add contact
        </Button>
      }
    >
      {list.isError ? (
        <QueryErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : list.isPending ? (
        <LoadingState />
      ) : (
        <RegisterTable items={list.data.items} columns={columns} emptyLabel="No contacts yet." onEdit={(c) => setDrawer({ open: true, contact: c })} />
      )}
      <ContactFormDrawer open={drawer.open} contact={drawer.contact} accountId={accountId} onClose={() => setDrawer({ open: false, contact: null })} />
    </Card>
  );
}

function AccountInterests({ accountId }: { accountId: string }) {
  const list = useInterests({ accountId, skip: 0, limit: 100 });
  if (list.isError) return <QueryErrorState error={list.error} onRetry={() => list.refetch()} />;
  if (list.isPending) return <LoadingState />;
  if (!list.data.total) return <EmptyState>No sales interests you can see on this account.</EmptyState>;
  return (
    <Card bodyClassName="p-0">
      <ul className="divide-y divide-slate-100">
        {list.data.items.map((i) => (
          <li key={i.id}>
            <Link href={`/interests/${i.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-slate-50">
              <span className="min-w-0 flex-1 truncate font-semibold text-slate-800">{i.title}</span>
              <span className="text-xs text-slate-500">{i.owner_name}</span>
              <StatusBadge value={i.status} />
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function ContactDetailView({ id }: { id: string }) {
  const router = useRouter();
  const role = useRole();
  const contact = useContact(id);
  const [editing, setEditing] = React.useState(false);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const remove = useDeleteContact();
  const banner = usePageBanner();

  if (contact.isError)
    return (
      <ScreenState>
        <QueryErrorState error={contact.error} onRetry={() => contact.refetch()} />
      </ScreenState>
    );
  if (contact.isPending)
    return (
      <ScreenState>
        <LoadingState />
      </ScreenState>
    );
  const c = contact.data;

  return (
    <PageShell
      crumbs={[{ label: "Home", href: "/dashboard" }, { label: "Contacts", href: "/contacts" }, { label: c.name }]}
      title={c.name}
      subtitle={
        <>
          {c.designation ? `${c.designation} at ` : ""}
          <Link href={`/accounts/${c.account_id}`} className="font-semibold text-[#1a6fc4] hover:underline">
            {c.account_name}
          </Link>
        </>
      }
      wide={false}
      actions={
        <>
          <Button variant="outline" onClick={() => setEditing(true)}>
            <Pencil className="size-4" /> Edit
          </Button>
          {role === "ADMIN" ? (
            <Button variant="destructive" onClick={() => setConfirmDelete(true)}>
              <Trash2 className="size-4" /> Delete
            </Button>
          ) : null}
        </>
      }
    >
      <div className="space-y-5">
        <Card title="Details">
          <InfoList
            rows={[
              ["Account", c.account_name],
              ["Designation", c.designation],
              ["Email", c.email],
              ["Phone", c.phone],
              ["Remarks", c.remarks],
              ["Created", formatDayMonYear(c.created_at)],
            ]}
          />
        </Card>
        <Card title="Attachments">
          <AttachmentsPanel entityType="contact" entityId={c.id} />
        </Card>
      </div>
      <ContactFormDrawer open={editing} contact={c} onClose={() => setEditing(false)} />
      <ConfirmationDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete contact?"
        message="Contacts created from a converted lead are kept for that lead's history."
        confirmLabel="Delete"
        confirmVariant="destructive"
        onConfirm={() =>
          remove.mutate(c.id, {
            onSuccess: () => {
              banner.showSuccess(`${c.name} deleted.`, { persistThroughNavigation: true });
              router.push("/contacts");
            },
            onError: (err) => banner.showError(err instanceof ApiError ? err.message : "Could not delete the contact."),
          })
        }
      />
    </PageShell>
  );
}
