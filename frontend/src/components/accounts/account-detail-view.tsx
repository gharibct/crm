"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, Pencil, Plus } from "lucide-react";

import { ActivityFormDrawer, type ActivityPreset } from "@/components/activities/activity-form-drawer";
import { ActivityTimelineCards } from "@/components/activities/activity-timeline-cards";
import { LogActivitySplitButton } from "@/components/activities/log-activity-split-button";
import { AttachmentsPanel } from "@/components/attachments/attachments-panel";
import { ConfirmationDialog } from "@/components/forms/confirmation-dialog";
import { GatedButton } from "@/components/forms/gated-button";
import { StatusBadge } from "@/components/forms/status-badge";
import { InitiativeTable } from "@/components/initiatives/initiatives-view";
import { OrderList } from "@/components/orders/order-list";
import { HistoryPanel } from "@/components/shared/history-panel";
import { KpiRow, KpiTile, LoadingState, PageShell, ScreenState, Tabs } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { TaskFormDrawer } from "@/components/tasks/task-form-drawer";
import { TaskList } from "@/components/tasks/task-list";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useAccount, useDeleteAccount, type Account } from "@/lib/api/accounts";
import { ASSIGNING_ROLES, SELLING_ROLES } from "@/lib/api/auth";
import { ApiError } from "@/lib/api/client";
import { useInitiatives, type Initiative } from "@/lib/api/initiatives";
import { formatDayMon, formatDayMonYear } from "@/lib/format-date";
import { formatMoney } from "@/lib/money";
import { ROLE_LABELS, roleList } from "@/lib/role-labels";
import { usePageBanner } from "@/stores/page-banner";
import { useRole } from "@/stores/session";
import { AccountFormDrawer } from "./account-form-drawer";
import { AccountMoreMenu } from "./account-more-menu";
import { AccountOverview } from "./account-overview";
import { AccountSidePanel } from "./account-side-panel";
import { AccountStatusDialog } from "./account-status-dialog";
import { ContactFormDrawer } from "./contact-form-drawer";
import { ContactTable } from "./contacts-view";

// /accounts/[id] (design-ideas/customers/AccountDetail.dc.html, REVIEW.md items 7-11).

type Tab = "overview" | "initiatives" | "contacts" | "activities" | "tasks" | "orders" | "files";

export function AccountDetailView({ id }: { id: string }) {
  const query = useAccount(id);
  if (query.isLoading) return <ScreenState><LoadingState /></ScreenState>;
  if (query.isError || !query.data) return <ScreenState><QueryErrorState error={query.error} onRetry={() => query.refetch()} /></ScreenState>;
  return <Detail account={query.data} />;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The most recent Closed Won initiative (for the nudge banner). */
function latestWon(items: Initiative[] | undefined): Initiative | null {
  return (items ?? [])
    .filter((si) => si.stage_type === "won" && si.actual_close_date)
    .reduce<Initiative | null>((best, si) => (!best || si.actual_close_date! > best.actual_close_date! ? si : best), null);
}

/** Review item 7: interaction is stale (the list's rule), or a deal was won after the last one. */
function Nudge({ a, won, reason, onLog }: { a: Account; won: Initiative | null; reason: string | null; onLog: () => void }) {
  const stale = a.attention_reasons.includes("no_recent_interaction");
  const wonSince = !!a.last_won_date && (!a.last_interaction_date || a.last_won_date > a.last_interaction_date);
  if (a.account_status !== "Approved" || (!stale && !wonSince)) return null;
  const last = a.last_interaction_date
    ? `Last interaction logged ${plural(a.days_since_interaction, "day")} ago (${formatDayMon(a.last_interaction_date)}).`
    : "No customer interaction logged yet.";
  const why = wonSince
    ? ` ${won?.name ?? "A deal"} was won on ${formatDayMon(a.last_won_date!)}, so recent contact isn't being recorded.`
    : " Log calls, meetings and emails so the account doesn't look quiet.";
  return (
    <div role="status" className="mb-3.5 flex flex-wrap items-center gap-2.5 rounded-lg border border-warning-border bg-warning-wash px-3.5 py-2.5 text-[13px] text-attention-fg">
      <AlertCircle className="size-4 flex-none" aria-hidden />
      <span className="min-w-0 flex-1"><b>{last}</b>{why}</span>
      <GatedButton reason={reason} size="sm" variant="outline" className="border-warning bg-surface text-warning" onClick={onLog}>
        Log activity
      </GatedButton>
    </div>
  );
}

function Detail({ account: a }: { account: Account }) {
  const router = useRouter();
  const role = useRole();
  const banner = usePageBanner();
  const [tab, setTab] = React.useState<Tab>("overview");
  const [editing, setEditing] = React.useState(false);
  const [statusOpen, setStatusOpen] = React.useState(false);
  const [historyOpen, setHistoryOpen] = React.useState(false);
  const [contactOpen, setContactOpen] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const [logging, setLogging] = React.useState<ActivityPreset | null>(null);
  const [taskOpen, setTaskOpen] = React.useState(false);
  const remove = useDeleteAccount();
  const initiatives = useInitiatives({ account_id: a.id }, { skip: 0, limit: 100, sort: "-updated" });

  const canAssign = !!role && ASSIGNING_ROLES.includes(role);
  const canSell = !!role && SELLING_ROLES.includes(role);
  const approved = a.account_status === "Approved";
  const notApproved = approved ? null : `${a.account_status} accounts can't be used until they are Approved`;
  const logReason = notApproved && "Activities can be logged only on Approved accounts.";
  const preset: ActivityPreset = { context_type: "account", account_id: a.id, account_name: a.name };
  const log = (typeId?: string) => setLogging({ ...preset, type_id: typeId });
  const canAddContact = canSell && a.account_status !== "Inactive";
  const won = latestWon(initiatives.data?.items);

  return (
    <PageShell
      crumbs={[{ label: "Accounts", href: "/accounts" }, { label: a.code }]}
      title={
        <span className="flex flex-wrap items-center gap-2">
          {a.name}
          <StatusBadge value={a.lifecycle_status} size="lg" />
          <span className="rounded-full bg-status-prospect-bg px-2.5 py-0.5 text-[13px] font-semibold text-status-prospect-fg">
            {a.account_status} · {a.engagement_status}
          </span>
          {a.is_strategic ? (
            <span className="rounded-full bg-status-opportunity-bg px-2.5 py-0.5 text-[13px] font-bold text-status-opportunity-fg">Strategic</span>
          ) : null}
        </span>
      }
      subtitle={[a.account_type, a.vertical_name || "Vertical not set", [a.geography_name, a.region_name].filter(Boolean).join(" › "), `Owner ${a.owner_name}`].filter(Boolean).join(" · ")}
      actions={
        <>
          <GatedButton reason={a.can_edit ? null : "Only the owner, their manager or sales leadership can edit this account"} variant="outline" size="lg" onClick={() => setEditing(true)}>
            <Pencil className="size-4" /> Edit
          </GatedButton>
          <LogActivitySplitButton variant="outline" reason={logReason} onLog={log} onTask={() => setTaskOpen(true)} />
          <GatedButton
            size="lg"
            reason={notApproved ?? (canSell ? null : "Only sales roles create Sales Initiatives")}
            onClick={() => router.push(`/initiatives/new?account=${a.id}&account_name=${encodeURIComponent(a.name)}`)}
          >
            <Plus className="size-4" /> New initiative
          </GatedButton>
          <AccountMoreMenu
            statusReason={canAssign ? null : `Only a ${roleList(ASSIGNING_ROLES)} can change the status`}
            deleteReason={role === "ADMIN" ? null : `Only an ${ROLE_LABELS.ADMIN} can delete accounts`}
            onChangeStatus={() => setStatusOpen(true)}
            onShowHistory={() => setHistoryOpen(true)}
            onDelete={() => setDeleting(true)}
          />
        </>
      }
    >
      {!approved ? (
        <p className="mb-3.5 rounded-lg border border-warning-border bg-warning-wash p-3 text-sm text-warning">
          {a.account_status === "Fresh"
            ? `This account is Fresh: a ${roleList(ASSIGNING_ROLES)} must approve it before it can be used in Sales Initiatives, Activities or other transactions.`
            : "This account is Inactive: it is not available for new transactions. Its history stays accessible."}
        </p>
      ) : null}
      <Nudge a={a} won={won} reason={logReason} onLog={() => log()} />

      <KpiRow>
        <KpiTile
          tone="green"
          label="Customer value"
          value={formatMoney(a.customer_value)}
          sub={a.customer_since ? `Confirmed orders · customer since ${formatDayMonYear(a.customer_since)}` : "Confirmed orders only"}
        />
        <KpiTile
          tone="blue"
          label="Open pipeline"
          value={formatMoney(a.open_pipeline)}
          sub={`${plural(a.open_opportunity_count, "open initiative")} · ${formatMoney(a.weighted_pipeline)} weighted`}
        />
        <KpiTile
          tone="violet"
          label="Open orders"
          value={formatMoney(a.open_order_value)}
          sub={a.open_order_count ? plural(a.open_order_count, "open order") : "No open orders"}
        />
        <KpiTile
          tone="amber"
          label={a.current_fy ? `Won in ${a.current_fy}` : "Won this FY"}
          value={formatMoney(a.won_this_fy)}
          sub={
            a.won_this_fy_count
              ? `${plural(a.won_this_fy_count, "initiative")}${won?.actual_close_date ? ` · last ${formatDayMonYear(won.actual_close_date)}` : ""}`
              : a.last_won_date ? `Last win ${formatDayMonYear(a.last_won_date)}` : "No wins yet"
          }
        />
      </KpiRow>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex min-w-0 flex-col gap-3.5">
          <Tabs<Tab>
            variant="pill"
            tabs={[
              { id: "overview", label: "Overview" },
              { id: "initiatives", label: "Initiatives", count: initiatives.data?.total },
              { id: "contacts", label: "Contacts", count: a.contact_count },
              { id: "activities", label: "Activities" },
              { id: "tasks", label: "Tasks" },
              { id: "orders", label: "Orders" },
              { id: "files", label: "Attachments" },
            ]}
            active={tab}
            onChange={setTab}
          />
          {tab === "overview" ? (
            <AccountOverview account={a} initiatives={initiatives} canAddContact={canAddContact} onAddContact={() => setContactOpen(true)} onShowTab={setTab} />
          ) : null}
          {tab === "initiatives" ? (
            initiatives.isLoading ? <LoadingState /> : initiatives.isError ? <QueryErrorState error={initiatives.error} onRetry={() => initiatives.refetch()} /> : initiatives.data?.items.length ? (
              <InitiativeTable items={initiatives.data.items} compact onOpen={(si) => router.push(`/initiatives/${si.id}`)} />
            ) : (
              <p className="py-8 text-center text-ink-muted">No Sales Initiatives yet.</p>
            )
          ) : null}
          {tab === "contacts" ? (
            <div>
              <div className="mb-3 flex justify-end">
                <Button size="sm" onClick={() => setContactOpen(true)} disabled={!canAddContact}><Plus className="size-3.5" /> Add contact</Button>
              </div>
              <ContactTable filter={{ account_id: a.id }} showAccount={false} />
            </div>
          ) : null}
          {tab === "activities" ? (
            <ActivityTimelineCards filter={{ account_id: a.id }} preset={preset} logReason={logReason} description="Calls, emails, meetings and notes at this account and its initiatives" />
          ) : null}
          {tab === "tasks" ? <TaskList filter={{ account_id: a.id, view: "all" }} preset={{ account_id: a.id, account_name: a.name }} /> : null}
          {tab === "orders" ? <OrderList filter={{ account_id: a.id }} preset={{ account_id: a.id, account_name: a.name }} /> : null}
          {tab === "files" ? <AttachmentsPanel variant="full" entityType="account" entityId={a.id} description="Contracts, agreements and account documents" /> : null}
        </div>
        <AccountSidePanel account={a} logReason={logReason} onLog={log} onTask={() => setTaskOpen(true)} />
      </div>

      <ActivityFormDrawer open={!!logging} activity={null} preset={logging ?? undefined} onClose={() => setLogging(null)} />
      <TaskFormDrawer open={taskOpen} task={null} preset={{ account_id: a.id, account_name: a.name }} onClose={() => setTaskOpen(false)} />
      <AccountFormDrawer open={editing} account={a} onClose={() => setEditing(false)} />
      <ContactFormDrawer open={contactOpen} contact={null} accountId={a.id} accountName={a.name} onClose={() => setContactOpen(false)} />
      <AccountStatusDialog account={a} open={statusOpen} onClose={() => setStatusOpen(false)} />
      <Sheet open={historyOpen} onOpenChange={setHistoryOpen}>
        <SheetContent className="lg:w-[44%]">
          <SheetHeader>
            <SheetTitle>Change history</SheetTitle>
            <SheetDescription>{a.code} · {a.name}: who changed what, and when.</SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">{historyOpen ? <HistoryPanel entityType="account" entityId={a.id} /> : null}</div>
        </SheetContent>
      </Sheet>
      <ConfirmationDialog
        open={deleting}
        onOpenChange={setDeleting}
        title="Delete account?"
        message={`${a.code} · ${a.name} will be removed permanently. Accounts with Sales Initiatives, Activities, Orders, Contacts or Tasks cannot be deleted; set them Inactive instead.`}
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
