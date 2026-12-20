"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";

import { ActivityFormDrawer, type ActivityPreset } from "@/components/activities/activity-form-drawer";
import { ActivityTimelineCards } from "@/components/activities/activity-timeline-cards";
import { LogActivitySplitButton } from "@/components/activities/log-activity-split-button";
import { AttachmentsPanel } from "@/components/attachments/attachments-panel";
import { GatedButton } from "@/components/forms/gated-button";
import { LeadMiniList } from "@/components/leads/lead-mini-list";
import { OpportunityListTable } from "@/components/opportunities/opportunity-list-table";
import { RecordBackBar, RecordHeader, RecordNotice, TitlePill } from "@/components/opportunities/record-parts";
import { OrderList } from "@/components/orders/order-list";
import { Empty, Pager, plural } from "@/components/shared/glass-kit";
import { HistoryPanel } from "@/components/shared/history-panel";
import { OwnershipHistory } from "@/components/shared/ownership-history";
import { LoadingState, ScreenState, Tabs } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { TaskFormDrawer } from "@/components/tasks/task-form-drawer";
import { TaskTable } from "@/components/tasks/task-table";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useAccount, type Account, UNAPPROVED_STATUSES } from "@/lib/api/accounts";
import type { TaskSort } from "@/lib/api/engagement";
import { useLeads } from "@/lib/api/leads";
import { useOpportunities, type Opportunity } from "@/lib/api/opportunities";
import { formatDayMon, formatDayMonYear } from "@/lib/format-date";
import { formatMoney } from "@/lib/money";
import { useCan } from "@/stores/session";
import { AccountApprovalBar } from "./account-approval-bar";
import { AccountMoreMenu } from "./account-more-menu";
import { AccountOverview } from "./account-overview";
import { AccountSidePanel } from "./account-side-panel";
import { AccountContactsCard } from "./contacts-view";

// /accounts/[id] (REVIEW.md items 7-11). No UX design yet: built on the opportunity record's skeleton (back bar,
// record header, summary card, pill tabs, glass cards, side panel); logged in docs/UI_REDESIGN.md, Designed by dev.

type Tab = "overview" | "leads" | "opportunities" | "contacts" | "activities" | "tasks" | "orders" | "files";

export function AccountDetailView({ id }: { id: string }) {
  const query = useAccount(id);
  if (query.isLoading) return <ScreenState><LoadingState /></ScreenState>;
  if (query.isError || !query.data) return <ScreenState><QueryErrorState error={query.error} onRetry={() => query.refetch()} /></ScreenState>;
  return <Detail account={query.data} />;
}

/** The most recent Closed Won opportunity (for the nudge banner). */
function latestWon(items: Opportunity[] | undefined): Opportunity | null {
  return (items ?? [])
    .filter((si) => si.stage_type === "won" && si.actual_close_date)
    .reduce<Opportunity | null>((best, si) => (!best || si.actual_close_date! > best.actual_close_date! ? si : best), null);
}

/** Review item 7: interaction is stale (the list's rule), or a deal was won after the last one. */
function Nudge({ a, won, reason, onLog }: { a: Account; won: Opportunity | null; reason: string | null; onLog: () => void }) {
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
    <RecordNotice
      action={
        <GatedButton reason={reason} variant="outline" className="h-8" onClick={onLog}>
          Log activity
        </GatedButton>
      }
    >
      <b>{last}</b>
      {why}
    </RecordNotice>
  );
}

/** One figure of the summary card (the opportunity record's key facts). */
function Fact({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="flex min-w-0 flex-col">
      <small className="text-xs leading-[19px] text-ink-muted">{label}</small>
      <b className="mt-1.5 text-2xl leading-tight font-medium tracking-tight whitespace-nowrap text-ink tabular-nums">{value}</b>
      <span className="mt-1 truncate text-xs text-ink-muted" title={sub}>
        {sub}
      </span>
    </div>
  );
}

const LIFECYCLE_PILL: Record<Account["lifecycle_status"], string> = {
  Customer: "bg-success-soft text-success",
  Prospect: "bg-status-prospect-bg text-status-prospect-fg",
  Lead: "bg-status-lead-bg text-status-lead-fg",
  Opportunity: "bg-status-opportunity-bg text-status-opportunity-fg",
};

const OPPORTUNITY_PAGE = 10;

/** Opportunities tab: the Sales opportunities list table for this account, sorted on its headers, paged on the server. */
function AccountOpportunities({ a, newReason, onNew }: { a: Account; newReason: string | null; onNew: () => void }) {
  const [sort, setSort] = React.useState("-value");
  const [skip, setSkip] = React.useState(0);
  const list = useOpportunities({ account_id: a.id }, { skip, limit: OPPORTUNITY_PAGE, sort });
  return (
    <section aria-label="Sales opportunities" className="rounded-card border border-glass-line bg-glass-card pt-5 pb-4 shadow-card backdrop-blur-[var(--blur-card)] sm:pt-6">
      <div className="mb-3 flex flex-wrap items-start gap-3 px-5 sm:px-6">
        <div className="min-w-0">
          <h2 className="text-md font-semibold text-ink">Sales opportunities</h2>
          <p className="mt-1 text-xs text-ink-muted">Every opportunity at this account, open and closed · select a row to open it</p>
        </div>
        <GatedButton reason={newReason} variant="outline" className="ml-auto h-8" onClick={onNew}>
          <Plus className="size-3.5" /> New opportunity
        </GatedButton>
      </div>
      {list.isLoading ? (
        <LoadingState />
      ) : list.isError ? (
        <div className="px-5 sm:px-6">
          <QueryErrorState error={list.error} onRetry={() => list.refetch()} />
        </div>
      ) : !list.data?.items.length ? (
        <Empty title="No opportunities yet">Start one when there is interest at this account.</Empty>
      ) : (
        <>
          <OpportunityListTable
            items={list.data.items}
            sort={sort}
            onSort={(s) => {
              setSort(s);
              setSkip(0);
            }}
          />
          <Pager skip={skip} limit={OPPORTUNITY_PAGE} total={list.data.total} onPage={setSkip} />
        </>
      )}
    </section>
  );
}

/** Leads tab: every lead at this account (open, converted, disqualified), paged on the server. */
function AccountLeads({ a, newReason, onNew }: { a: Account; newReason: string | null; onNew: () => void }) {
  const [skip, setSkip] = React.useState(0);
  const list = useLeads({ account_id: a.id, status: "" }, { skip, limit: OPPORTUNITY_PAGE, sort: "-updated" });
  return (
    <section aria-label="Leads" className="rounded-card border border-glass-line bg-glass-card px-5 pt-5 pb-4 shadow-card backdrop-blur-[var(--blur-card)] sm:px-6 sm:pt-6">
      <div className="mb-3 flex flex-wrap items-start gap-3">
        <div className="min-w-0">
          <h2 className="text-md font-semibold text-ink">Leads</h2>
          <p className="mt-1 text-xs text-ink-muted">Interest being qualified at this account, and the leads already converted or disqualified</p>
        </div>
        <GatedButton reason={newReason} variant="outline" className="ml-auto h-8" onClick={onNew}>
          <Plus className="size-3.5" /> New lead
        </GatedButton>
      </div>
      {list.isLoading ? (
        <LoadingState />
      ) : list.isError ? (
        <QueryErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data?.items.length ? (
        <Empty title="No leads yet">Record interest here before it becomes an opportunity.</Empty>
      ) : (
        <>
          <LeadMiniList items={list.data.items} />
          <Pager skip={skip} limit={OPPORTUNITY_PAGE} total={list.data.total} onPage={setSkip} />
        </>
      )}
    </section>
  );
}

function Detail({ account: a }: { account: Account }) {
  const router = useRouter();
  const canAddContact = useCan("contact.create");
  const canCreateOpportunity = useCan("opportunity.create");
  const [tab, setTab] = React.useState<Tab>("overview");
  const [historyOpen, setHistoryOpen] = React.useState(false);
  const [logging, setLogging] = React.useState<ActivityPreset | null>(null);
  const [taskOpen, setTaskOpen] = React.useState(false);
  const [taskSort, setTaskSort] = React.useState<TaskSort>("due");
  const opportunities = useOpportunities({ account_id: a.id }, { skip: 0, limit: 100, sort: "-updated" });

  const approved = a.account_status === "Approved";
  // Fresh / Pending Approval / Sent Back accounts have never been approved, so they can't have opportunities,
  // activities or orders (all need an Approved account): those tabs are hidden until approval (user decision
  // 2026-11-24). Tasks can exist (they don't need approval). Inactive accounts were approved once: they keep
  // every tab for their history.
  const neverApproved = UNAPPROVED_STATUSES.includes(a.account_status);
  const notApproved = approved ? null : `${a.account_status} accounts can't be used until they are Approved`;
  const logReason = notApproved && "Activities can be logged only on Approved accounts.";
  const preset: ActivityPreset = { context_type: "account", account_id: a.id, account_name: a.name };
  const log = (typeId?: string) => setLogging({ ...preset, type_id: typeId });
  // Add contact is the full page, opened for this account; Back returns here (decision 2026-11-24).
  const addContact = () => router.push(`/contacts/new?account=${a.id}&account_name=${encodeURIComponent(a.name)}&from=account`);
  const addContactReason = !canAddContact ? "Your role doesn't add contacts" : a.account_status === "Inactive" ? "Inactive accounts don't take new contacts" : null;
  const newOpportunityReason = notApproved ?? (canCreateOpportunity ? null : "Your role doesn't create Opportunities");
  const newOpportunity = () => router.push(`/opportunities/new?account=${a.id}&account_name=${encodeURIComponent(a.name)}&from=account`);
  const newLead = () => router.push(`/leads/new?account=${a.id}&account_name=${encodeURIComponent(a.name)}`);
  const leads = useLeads({ account_id: a.id, status: "" }, { skip: 0, limit: 1 });
  const won = latestWon(opportunities.data?.items);
  const editReason = a.can_edit
    ? null
    : a.account_status === "Pending Approval"
      ? "Waiting for approval: it can be edited again once it's approved or sent back"
      : "Only the owner, their manager or sales leadership can edit this account";

  return (
    <main className="min-w-0 flex-1 px-4 pb-10 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-[1400px]">
        <RecordBackBar code={a.code} href="/accounts" label="Accounts" />
        <RecordHeader
          title={a.name}
          pills={
            <>
              <TitlePill className={LIFECYCLE_PILL[a.lifecycle_status]}>{a.lifecycle_status}</TitlePill>
              <TitlePill className={a.account_status === "Approved" ? "bg-brand-wash text-ink-body" : "bg-warning-soft text-warning"}>
                {a.account_status} · {a.engagement_status}
              </TitlePill>
              {a.is_strategic ? <TitlePill className="bg-status-opportunity-bg text-status-opportunity-fg">Strategic</TitlePill> : null}
            </>
          }
          meta={
            <>
              <span>{[a.code, a.account_type, a.vertical_name || "Vertical not set"].filter(Boolean).join(" · ")}</span>
              {a.geography_name ? <span>{[a.geography_name, a.region_name].filter(Boolean).join(" › ")}</span> : null}
              <span>Owner {a.owner_name}</span>
            </>
          }
          actions={
            <>
              <LogActivitySplitButton variant="outline" reason={logReason} onLog={log} onTask={() => setTaskOpen(true)} />
              <GatedButton reason={newOpportunityReason} variant="outline" onClick={newLead}>
                <Plus className="size-4" /> New lead
              </GatedButton>
              <GatedButton reason={newOpportunityReason} onClick={newOpportunity}>
                <Plus className="size-4" /> New opportunity
              </GatedButton>
              <AccountMoreMenu onShowHistory={() => setHistoryOpen(true)} />
            </>
          }
        />

        {!approved ? (
          <RecordNotice>
            {a.account_status === "Inactive"
              ? "This account is Inactive: it is not available for new transactions. Its history stays accessible."
              : `This account is ${a.account_status}: an account approver must approve it before it can be used in Opportunities, Activities or other transactions.`}
          </RecordNotice>
        ) : null}
        <Nudge a={a} won={won} reason={logReason} onLog={() => log()} />

        <section
          aria-label="Summary"
          className="grid grid-cols-2 gap-x-6 gap-y-5 rounded-card border border-glass-line bg-glass-card px-6 py-5 shadow-card backdrop-blur-[var(--blur-card)] xl:grid-cols-4"
        >
          <Fact
            label="Customer value"
            value={formatMoney(a.customer_value)}
            sub={a.customer_since ? `Confirmed orders · customer since ${formatDayMonYear(a.customer_since)}` : "Confirmed orders only"}
          />
          <Fact label="Open pipeline" value={formatMoney(a.open_pipeline)} sub={`${plural(a.open_opportunity_count, "open opportunity")} · ${formatMoney(a.weighted_pipeline)} weighted`} />
          <Fact label="Open orders" value={formatMoney(a.open_order_value)} sub={a.open_order_count ? plural(a.open_order_count, "open order") : "No open orders"} />
          <Fact
            label={a.current_fy ? `Won in ${a.current_fy}` : "Won this FY"}
            value={formatMoney(a.won_this_fy)}
            sub={
              a.won_this_fy_count
                ? `${plural(a.won_this_fy_count, "opportunity")}${won?.actual_close_date ? ` · last ${formatDayMonYear(won.actual_close_date)}` : ""}`
                : a.last_won_date
                  ? `Last win ${formatDayMonYear(a.last_won_date)}`
                  : "No wins yet"
            }
          />
        </section>

        <div className="mt-4 grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="flex min-w-0 flex-col gap-4">
            <Tabs<Tab>
              variant="pill"
              tabs={[
                { id: "overview", label: "Overview" },
                ...(neverApproved ? [] : [{ id: "leads" as const, label: "Leads", count: leads.data?.total }]),
                ...(neverApproved ? [] : [{ id: "opportunities" as const, label: "Opportunities", count: opportunities.data?.total }]),
                { id: "contacts", label: "Contacts", count: a.contact_count },
                ...(neverApproved ? [] : [{ id: "orders" as const, label: "Orders" }]),
                { id: "files", label: "Attachments" },
              ]}
              // Less-used tabs behind More, as on the opportunity record (user decision 2026-12-02).
              more={[
                ...(neverApproved ? [] : [{ id: "activities" as const, label: "Activities" }]),
                { id: "tasks", label: "Tasks" },
              ]}
              active={tab}
              onChange={setTab}
            />
            {/* Kept mounted while another tab shows, so a card being edited keeps its input (inline section
                editing, user decision 2026-12-03). */}
            <div hidden={tab !== "overview"}>
              <AccountOverview account={a} editReason={editReason} canAddContact={!addContactReason} onAddContact={addContact} />
            </div>
            {tab === "leads" ? <AccountLeads a={a} newReason={newOpportunityReason} onNew={newLead} /> : null}
            {tab === "opportunities" ? <AccountOpportunities a={a} newReason={newOpportunityReason} onNew={newOpportunity} /> : null}
            {tab === "contacts" ? <AccountContactsCard accountId={a.id} addReason={addContactReason} onAdd={addContact} /> : null}
            {tab === "activities" ? (
              <ActivityTimelineCards filter={{ account_id: a.id }} preset={preset} logReason={logReason} capture={{ context: { account_code: a.code }, label: a.name }} description="Calls, emails, meetings and notes at this account, its leads and opportunities" />
            ) : null}
            {tab === "tasks" ? (
              <TaskTable
                header={
                  <div className="flex flex-wrap items-start gap-3">
                    <div className="min-w-0">
                      <h2 className="text-md font-semibold text-ink">Tasks</h2>
                      <p className="mt-1 text-xs text-ink-muted">Tasks for this account, its leads and opportunities, open first</p>
                    </div>
                    <Button variant="outline" className="ml-auto h-8" onClick={() => setTaskOpen(true)}>
                      <Plus className="size-3.5" /> New task
                    </Button>
                  </div>
                }
                filter={{ account_id: a.id, view: "all" }}
                showClosed
                sort={taskSort}
                onSort={setTaskSort}
                onShowClosed={() => undefined}
                emptyText="No tasks for this account yet."
              />
            ) : null}
            {tab === "orders" ? <OrderList filter={{ account_id: a.id }} preset={{ account_id: a.id, account_name: a.name }} /> : null}
            {tab === "files" ? <AttachmentsPanel variant="full" entityType="account" entityId={a.id} description="Contracts, agreements and account documents" /> : null}
          </div>
          <AccountSidePanel account={a} logReason={logReason} onLog={log} onTask={() => setTaskOpen(true)} />
        </div>
        <AccountApprovalBar account={a} />
      </div>

      <ActivityFormDrawer open={!!logging} activity={null} preset={logging ?? undefined} onClose={() => setLogging(null)} />
      <TaskFormDrawer open={taskOpen} task={null} preset={{ account_id: a.id, account_name: a.name }} onClose={() => setTaskOpen(false)} />
      <Sheet open={historyOpen} onOpenChange={setHistoryOpen}>
        <SheetContent className="lg:w-[44%]">
          <SheetHeader>
            <SheetTitle>Change history</SheetTitle>
            <SheetDescription>
              {a.code} · {a.name}: who changed what, and when.
            </SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">{historyOpen ? (
              <div className="flex flex-col gap-5">
                <OwnershipHistory entityType="account" entityId={a.id} />
                <HistoryPanel entityType="account" entityId={a.id} />
              </div>
            ) : null}</div>
        </SheetContent>
      </Sheet>
    </main>
  );
}
