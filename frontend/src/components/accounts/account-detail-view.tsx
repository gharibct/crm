"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, Pencil, Plus, Trash2 } from "lucide-react";

import { ActivityTimeline } from "@/components/activities/activity-timeline";
import { AttachmentsPanel } from "@/components/attachments/attachments-panel";
import { ConfirmationDialog } from "@/components/forms/confirmation-dialog";
import { Field } from "@/components/forms/form-primitives";
import { StatusBadge } from "@/components/forms/status-badge";
import { InitiativeTable } from "@/components/initiatives/initiatives-view";
import { OrderList } from "@/components/orders/order-list";
import { HistoryPanel } from "@/components/shared/history-panel";
import { Card, InfoList, KpiRow, KpiTile, LoadingState, PageShell, ScreenState, Tabs } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { TaskList } from "@/components/tasks/task-list";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { ACCOUNT_STATUSES, useAccount, useChangeAccountStatus, useDeleteAccount, type Account, type AccountStatus } from "@/lib/api/accounts";
import { ASSIGNING_ROLES, SELLING_ROLES } from "@/lib/api/auth";
import { ApiError } from "@/lib/api/client";
import { useInitiatives } from "@/lib/api/initiatives";
import { formatDayMonYear } from "@/lib/format-date";
import { formatMoney } from "@/lib/money";
import { usePageBanner } from "@/stores/page-banner";
import { useRole } from "@/stores/session";
import { AccountFormDrawer } from "./account-form-drawer";
import { ContactFormDrawer } from "./contact-form-drawer";
import { ContactTable } from "./contacts-view";

type Tab = "initiatives" | "contacts" | "activities" | "tasks" | "orders" | "audit" | "files";

/** Account 360°: master data, derived status and values, and every related record. */
export function AccountDetailView({ id }: { id: string }) {
  const query = useAccount(id);
  if (query.isLoading) return <ScreenState><LoadingState /></ScreenState>;
  if (query.isError || !query.data) return <ScreenState><QueryErrorState error={query.error} onRetry={() => query.refetch()} /></ScreenState>;
  return <Detail account={query.data} />;
}

const d = (v: string | null) => (v ? formatDayMonYear(v) : null);

function Detail({ account: a }: { account: Account }) {
  const router = useRouter();
  const role = useRole();
  const banner = usePageBanner();
  const [tab, setTab] = React.useState<Tab>("initiatives");
  const [editing, setEditing] = React.useState(false);
  const [statusOpen, setStatusOpen] = React.useState(false);
  const [contactOpen, setContactOpen] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const remove = useDeleteAccount();
  const initiatives = useInitiatives({ account_id: a.id }, { skip: 0, limit: 100, sort: "-updated" });
  const canAssign = !!role && ASSIGNING_ROLES.includes(role);
  const canSell = !!role && SELLING_ROLES.includes(role);
  const approved = a.account_status === "Approved";

  return (
    <PageShell
      crumbs={[{ label: "Accounts", href: "/accounts" }, { label: a.name }]}
      title={
        <span className="flex flex-wrap items-center gap-2">
          {a.name}
          <StatusBadge value={a.account_status} size="lg" />
          <StatusBadge value={a.lifecycle_status} size="lg" />
          <StatusBadge value={a.engagement_status} size="lg" />
          {a.is_strategic ? <span className="text-sm font-bold text-violet-700">★ Strategic</span> : null}
        </span>
      }
      subtitle={[a.code, a.account_type, a.vertical_name, [a.geography_name, a.region_name].filter(Boolean).join(" › "), `Owner ${a.owner_name}`].filter(Boolean).join(" · ")}
      actions={
        <>
          <Button variant="outline" onClick={() => setEditing(true)} disabled={!a.can_edit}><Pencil className="size-4" /> Edit</Button>
          <Button variant="outline" onClick={() => setStatusOpen(true)} disabled={!canAssign} title={canAssign ? undefined : "Sales Manager, Sales Head or Administrator"}>
            <CheckCircle2 className="size-4" /> Change status
          </Button>
          <Button
            onClick={() => router.push(`/initiatives?create=1&account=${a.id}&account_name=${encodeURIComponent(a.name)}`)}
            disabled={!approved || !canSell}
            title={approved ? undefined : "Only Approved accounts can be used in Sales Initiatives"}
          >
            <Plus className="size-4" /> New Sales Initiative
          </Button>
          {role === "ADMIN" ? (
            <Button variant="ghost" onClick={() => setDeleting(true)} aria-label="Delete account"><Trash2 className="size-4" /></Button>
          ) : null}
        </>
      }
    >
      {!approved ? (
        <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
          {a.account_status === "Fresh"
            ? "This account is Fresh: it must be Approved before it can be used in Sales Initiatives, Activities or other transactions."
            : "This account is Inactive: it is not available for new transactions. Its history stays accessible."}
        </p>
      ) : null}

      <KpiRow>
        <KpiTile tone="green" label="Customer Value" value={formatMoney(a.customer_value)} sub={a.customer_since ? `Customer since ${formatDayMonYear(a.customer_since)}` : "Confirmed orders only"} />
        <KpiTile tone="blue" label="Open pipeline" value={formatMoney(a.open_pipeline)} sub={`${a.open_opportunity_count} open Opportunities`} />
        <KpiTile tone="amber" label="Weighted pipeline" value={formatMoney(a.weighted_pipeline)} sub="Value × probability" />
        <KpiTile tone="violet" label="Open order value" value={formatMoney(a.open_order_value)} sub={a.last_order_date ? `Last order ${formatDayMonYear(a.last_order_date)}` : "No orders yet"} />
      </KpiRow>

      <div className="mb-6 grid gap-4 lg:grid-cols-3">
        <Card title="Account information" className="lg:col-span-2">
          <InfoList
            rows={[
              ["Parent Account", a.parent_account_id ? <Link key="p" href={`/accounts/${a.parent_account_id}`} className="hover:underline">{a.parent_account_name}</Link> : null],
              ["HQ", a.hq],
              ["Phone", a.phone],
              ["Website", a.website],
              ["Account Currency", a.currency],
              ["Billing Address", a.billing_address],
              ["Description", a.description],
            ]}
          />
        </Card>
        <Card title="Key dates">
          <InfoList
            rows={[
              ["Last interaction", d(a.last_interaction_date)],
              ["Last won opportunity", d(a.last_won_date)],
              ["First order", d(a.first_order_date)],
              ["Last order", d(a.last_order_date)],
              ["Customer since", d(a.customer_since)],
              ["Contacts", String(a.contact_count)],
            ]}
          />
          {a.order_value_by_fy.length ? (
            <div className="mt-4 border-t border-slate-100 pt-3 text-sm">
              <div className="mb-1 text-xs font-semibold text-slate-500 uppercase">Order value by financial year</div>
              {a.order_value_by_fy.map((r) => (
                <div key={r.fy} className="flex justify-between"><span>{r.fy}</span><span className="tabular-nums">{formatMoney(r.value)}</span></div>
              ))}
            </div>
          ) : null}
        </Card>
      </div>

      <Tabs<Tab>
        tabs={[
          { id: "initiatives", label: "Sales Initiatives", count: initiatives.data?.total },
          { id: "contacts", label: "Contacts", count: a.contact_count },
          { id: "activities", label: "Activity timeline" },
          { id: "tasks", label: "Tasks" },
          { id: "orders", label: "Orders" },
          { id: "audit", label: "Audit" },
          { id: "files", label: "Attachments" },
        ]}
        active={tab}
        onChange={setTab}
      />
      {tab === "initiatives" ? (
        initiatives.isLoading ? <LoadingState /> : initiatives.isError ? <QueryErrorState error={initiatives.error} onRetry={() => initiatives.refetch()} /> : initiatives.data?.items.length ? (
          <InitiativeTable items={initiatives.data.items} compact onOpen={(si) => router.push(`/initiatives/${si.id}`)} />
        ) : (
          <p className="py-8 text-center text-slate-500">No Sales Initiatives yet.</p>
        )
      ) : null}
      {tab === "contacts" ? (
        <div>
          <div className="mb-3 flex justify-end">
            <Button size="sm" onClick={() => setContactOpen(true)} disabled={!canSell || a.account_status === "Inactive"}><Plus className="size-3.5" /> Add contact</Button>
          </div>
          <ContactTable filter={{ account_id: a.id }} showAccount={false} />
        </div>
      ) : null}
      {tab === "activities" ? (
        <ActivityTimeline filter={{ account_id: a.id }} preset={{ context_type: "account", account_id: a.id, account_name: a.name }} canLog={approved} />
      ) : null}
      {tab === "tasks" ? <TaskList filter={{ account_id: a.id, view: "all" }} preset={{ account_id: a.id, account_name: a.name }} /> : null}
      {tab === "orders" ? <OrderList filter={{ account_id: a.id }} preset={{ account_id: a.id, account_name: a.name }} /> : null}
      {tab === "audit" ? <HistoryPanel entityType="account" entityId={a.id} /> : null}
      {tab === "files" ? <Card><AttachmentsPanel entityType="account" entityId={a.id} /></Card> : null}

      <AccountFormDrawer open={editing} account={a} onClose={() => setEditing(false)} />
      <ContactFormDrawer open={contactOpen} contact={null} accountId={a.id} accountName={a.name} onClose={() => setContactOpen(false)} />
      <StatusDialog account={a} open={statusOpen} onClose={() => setStatusOpen(false)} />
      <ConfirmationDialog
        open={deleting}
        onOpenChange={setDeleting}
        title="Delete account?"
        message="Accounts with Sales Initiatives, Activities, Orders, Contacts or Tasks cannot be deleted; set them Inactive instead."
        onConfirm={() =>
          remove.mutate(a.id, {
            onSuccess: () => { banner.showSuccess("Account deleted.", { persistThroughNavigation: true }); router.push("/accounts"); },
            onError: (err) => { setDeleting(false); banner.showError(err instanceof ApiError ? err.message : "Could not delete the account."); },
          })
        }
      />
    </PageShell>
  );
}

function StatusDialog({ account, open, onClose }: { account: Account; open: boolean; onClose: () => void }) {
  const change = useChangeAccountStatus();
  const banner = usePageBanner();
  const [status, setStatus] = React.useState<AccountStatus>(account.account_status === "Fresh" ? "Approved" : account.account_status);
  const [remarks, setRemarks] = React.useState("");
  return (
    <Dialog open={open} onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Change Account Status</DialogTitle>
          <DialogDescription>Approval is an authorized status change. Inactivating keeps all existing records and history.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <Field label="Account Status" htmlFor="acc-status">
            <NativeSelect id="acc-status" value={status} onChange={(e) => setStatus(e.target.value as AccountStatus)}>
              {ACCOUNT_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Remarks" htmlFor="acc-status-remarks">
            <Textarea id="acc-status-remarks" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button
            disabled={change.isPending || status === account.account_status}
            onClick={() =>
              change.mutate(
                { id: account.id, status, remarks: remarks || null },
                {
                  onSuccess: () => { banner.showSuccess(`${account.name} is now ${status}.`); onClose(); },
                  onError: (err) => banner.showError(err instanceof ApiError ? err.message : "Could not change the status."),
                }
              )
            }
          >
            Save status
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
