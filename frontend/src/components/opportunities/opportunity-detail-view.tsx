"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRightLeft, MoreHorizontal } from "lucide-react";

import { ActivityTimelineCards } from "@/components/activities/activity-timeline-cards";
import { AttachmentsPanel } from "@/components/attachments/attachments-panel";
import { GatedButton } from "@/components/forms/gated-button";
import { StatusBadge } from "@/components/forms/status-badge";
import { OrderFormDrawer } from "@/components/orders/order-form-drawer";
import { LoadingState, ScreenState, Tabs } from "@/components/shared/page-shell";
import { PageBanner } from "@/components/shell/page-banner";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { stageArrowsFor } from "@/components/shared/stage-arrow-bar";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { stageById, todayIso, useConfig } from "@/lib/api/config";
import { useOpportunity, type Opportunity } from "@/lib/api/opportunities";
import { formatDayMonYear } from "@/lib/format-date";
import { OwnershipHistory } from "@/components/shared/ownership-history";
import { REPORTING_CURRENCY, formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { opportunityActionReasons, type ActionReasons } from "./opportunity-actions";
import { OpportunityBuyingCommittee } from "./opportunity-buying-committee";
import { OpportunityOverview } from "./opportunity-overview";
import { OpportunitySidePanel } from "./opportunity-side-panel";
import { OpportunityChangeHistory } from "./opportunity-change-history";
import { OpportunityStageHistory } from "./opportunity-stage-history";
import { OpportunityTasks } from "./opportunity-tasks";
import { useReviewPrefill, type ReviewRef } from "@/components/agents/review-apply";
import { LifecycleDialog, type LifecycleAction } from "./lifecycle-dialogs";
import { RevenueTab } from "./opportunity-delivery-tabs";
import { RecordBackBar, TitleStatus } from "./record-parts";
import { StageSteps } from "./stage-steps";

// Orders and Audit tabs removed (decision 2026-11-03, redesign): won records link to
// their orders from Overview; opportunity audit rows have no UI on this page.
type Tab = "overview" | "revenue" | "contacts" | "activities" | "tasks" | "history" | "files";

/** Opportunity record (UX blue-glass redesign, opportunity.html): sticky back bar, title with the status
 *  pill and actions, one summary card (numbered stage steps + key facts), pill tabs, and a sticky right rail
 *  with Next step and Next stage (or Outcome) and the Record card (created / modified). */
// No Line items tab (decision 2026-12-01): the lines are on Overview and edited on the Edit page.
// Sale Items tab hidden (user decision 2026-12-03, not needed for now); SaleItemsTab and its API stay for later.
const TABS: Tab[] = ["overview", "revenue", "contacts", "activities", "tasks", "history", "files"];

export function OpportunityDetailView({
  id,
  initialTab,
  initialAction,
  initialStage,
  source,
}: {
  id: string;
  initialTab?: string;
  initialAction?: string;
  initialStage?: string;
  source?: ReviewRef; // the stage comes from a weekly review suggestion
}) {
  const query = useOpportunity(id);
  if (query.isLoading) return <ScreenState><LoadingState /></ScreenState>;
  if (query.isError || !query.data) return <ScreenState><QueryErrorState error={query.error} onRetry={() => query.refetch()} /></ScreenState>;
  return <Detail si={query.data} initialTab={TABS.find((t) => t === initialTab)} openChangeStage={initialAction === "change-stage"} initialStage={initialStage} source={source} />;
}

function Detail({
  si,
  initialTab,
  openChangeStage = false,
  initialStage,
  source,
}: {
  si: Opportunity;
  initialTab?: Tab;
  openChangeStage?: boolean;
  initialStage?: string;
  source?: ReviewRef;
}) {
  const fromReview = useReviewPrefill(source);
  const router = useRouter();
  // ?tab=<id> opens a tab directly; an unknown one (e.g. an old ?tab=lines link) opens Overview.
  const [tab, setTab] = React.useState<Tab>(initialTab ?? "overview");
  const [ordering, setOrdering] = React.useState(false);
  const reasons = opportunityActionReasons(si);
  const logReason = reasons.addWork ?? (si.account_status === "Approved" ? null : "Activities can be logged only on Approved accounts.");
  // ?action=change-stage (the Edit page's Change stage link) opens the dialog when allowed.
  const [action, setAction] = React.useState<LifecycleAction | null>(openChangeStage && reasons.changeStage === null ? "transition" : null);
  const [presetStage, setPresetStage] = React.useState<string | undefined>(initialStage);

  const open = (a: LifecycleAction, stageId?: string) => {
    setPresetStage(stageId);
    setAction(a);
  };
  const followOn = () =>
    router.push(`/opportunities/new?account=${si.account_id}&account_name=${encodeURIComponent(si.account_name)}&follow_on=${si.id}&follow_on_code=${encodeURIComponent(si.code)}`);

  return (
    <main className="min-w-0 flex-1 px-4 pb-10 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-[1400px]">
        <RecordBackBar code={si.code} />
        <header className="mt-1 mb-5 flex flex-col gap-4 lg:flex-row lg:items-start lg:gap-6">
          <div className="min-w-0 flex-1">
            <Title si={si} />
            <Subtitle si={si} />
            <PageBanner />
          </div>
          <div className="flex flex-none flex-wrap gap-2 pt-1">
            {si.stage_type === "open" ? (
              <GatedButton reason={reasons.changeStage} onClick={() => open("transition")}>
                <ArrowRightLeft className="size-4" /> Change stage
              </GatedButton>
            ) : null}
            <MoreActions si={si} reasons={reasons} onAction={open} onCreateOrder={() => setOrdering(true)} onFollowOn={followOn} />
          </div>
        </header>

        <LockNotice si={si} />

        <section
          aria-label="Summary"
          className="rounded-card border border-glass-line bg-glass-card shadow-card backdrop-blur-[var(--blur-card)]"
        >
          <StageBar si={si} />
          <Facts si={si} />
        </section>

        <div className="mt-4 grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="flex min-w-0 flex-col gap-4">
            <Tabs<Tab>
              variant="pill"
              tabs={[
                { id: "overview", label: "Overview" },
                { id: "revenue", label: "Revenue" },
                { id: "tasks", label: "Tasks" },
                // No More menu: Activities (next to Tasks) and Timeline (was Stage history) shown directly
                // (user decisions 2026-12-03).
                { id: "activities", label: "Activities" },
                { id: "contacts", label: "Contacts" },
                { id: "files", label: "Attachments" },
                { id: "history", label: "Timeline" },
              ]}
              active={tab}
              onChange={setTab}
            />
            {/* Kept mounted while another tab shows, so a card being edited keeps its input (inline section
                editing, user decision 2026-12-03). */}
            <div hidden={tab !== "overview"}>
              <OpportunityOverview si={si} />
            </div>
            {tab === "revenue" ? <RevenueTab si={si} lockReason={reasons.delivery} /> : null}
            {tab === "contacts" ? (
              <OpportunityBuyingCommittee
                si={si}
                lockReason={reasons.contacts}
                logReason={logReason}
              />
            ) : null}
            {tab === "activities" ? (
              <ActivityTimelineCards
                filter={{ opportunity_id: si.id }}
                preset={{ context_type: "opportunity", opportunity_id: si.id, record_label: `${si.code} · ${si.name}` }}
                logReason={logReason}
                capture={{ context: { opportunity_code: si.code }, label: `${si.code} · ${si.name}` }}
                description="Calls, emails, meetings and notes on this opportunity"
              />
            ) : null}
            {tab === "tasks" ? <OpportunityTasks si={si} lockReason={reasons.addWork} /> : null}
            {tab === "history" ? (
              <div className="flex flex-col gap-5">
                <OwnershipHistory entityType="opportunity" entityId={si.id} />
                <OpportunityStageHistory id={si.id} />
                <OpportunityChangeHistory id={si.id} currency={si.currency} />
              </div>
            ) : null}
            {tab === "files" ? (
              <AttachmentsPanel
                variant="full"
                entityType="opportunity"
                entityId={si.id}
                removeLock={reasons.removeFile}
                description="Proposals, contracts and qualification documents"
              />
            ) : null}
          </div>

          <OpportunitySidePanel
            si={si}
            reasons={reasons}
            onMoveTo={(stageId) => open("transition", stageId)}
            onCreateOrder={() => setOrdering(true)}
          />
        </div>
      </div>

      <OrderFormDrawer
        open={ordering}
        order={null}
        preset={{ opportunity_id: si.id, opportunity_label: `${si.code} · ${si.name}`, account_id: si.account_id, account_name: si.account_name }}
        onClose={() => setOrdering(false)}
      />
      <LifecycleDialog
        si={si}
        action={action}
        presetStage={presetStage}
        onMoved={(stage) => (stage === initialStage ? fromReview?.onSaved(si.id) : undefined)}
        onClose={() => setAction(null)}
        onSplit={(created) => router.push(`/opportunities/${created.id}`)} />
    </main>
  );
}

function Title({ si }: { si: Opportunity }) {
  return (
    <h1 className="mb-2 flex flex-wrap items-center gap-2.5 text-4xl leading-[1.15] font-normal tracking-[-.03em] text-ink">
      {si.name}
      <span className="flex translate-y-[3px] flex-wrap gap-2 tracking-normal">
        <TitleStatus si={si} />
        {si.on_hold ? <StatusBadge value="On Hold" /> : null}
      </span>
    </h1>
  );
}

function Subtitle({ si }: { si: Opportunity }) {
  const area = [si.geography_name, si.region_name].filter(Boolean).join(" › ");
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm text-ink-muted">
      <Link href={`/accounts/${si.account_id}`} className="font-medium text-link hover:underline">
        {si.account_name}
      </Link>
      <span>
        {si.owner_name}
        {si.manager_name ? ` · ${si.manager_name}` : ""}
      </span>
      {area ? <span>{area}</span> : null}
      {si.lead_id ? (
        <span>
          Converted from{" "}
          <Link href={`/leads/${si.lead_id}`} className="font-medium text-link hover:underline">
            {si.lead_code}
          </Link>
        </span>
      ) : null}
      {si.origin_code ? (
        <span>
          {si.origin_type === "Split" ? "Split from " : "Follow-on of "}
          <Link href={`/opportunities/${si.origin_opportunity_id}`} className="font-medium text-link hover:underline">
            {si.origin_code}
          </Link>
        </span>
      ) : null}
    </div>
  );
}

/** ⋯ menu (redesign): Create customer order and Follow-on first, then Split / duplicate, Hold / Resume,
 *  (Copy link removed, user decision 2026-12-03). Unavailable items stay listed, disabled, with their reason underneath. */
function MoreActions({
  si,
  reasons,
  onAction,
  onCreateOrder,
  onFollowOn,
}: {
  si: Opportunity;
  reasons: ActionReasons;
  onAction: (a: LifecycleAction) => void;
  onCreateOrder: () => void;
  onFollowOn: () => void;
}) {
  type Item = { key: string; label: string; hint?: string; reason: string | null; run: () => void };
  const groups: Item[][] = [
    [
      { key: "order", label: "Create customer order", hint: "From this closed-won opportunity", reason: reasons.createOrder, run: onCreateOrder },
      { key: "follow", label: "Follow-on opportunity", hint: "Start the next opportunity for this account", reason: reasons.followOn, run: onFollowOn },
    ],
    [
      { key: "split", label: "Split / duplicate", reason: reasons.split, run: () => onAction("split") },
      si.on_hold
        ? { key: "resume", label: "Resume", reason: reasons.resume, run: () => onAction("resume") }
        : { key: "hold", label: "Put on hold", reason: reasons.hold, run: () => onAction("hold") },
    ],
  ];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="icon-lg" aria-label="More actions">
          <MoreHorizontal className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72 p-1.5">
        {groups.map((items, g) => (
          <React.Fragment key={g}>
            {g ? <DropdownMenuSeparator /> : null}
            {items.map((it) => (
              <DropdownMenuItem key={it.key} disabled={!!it.reason} onSelect={it.run} className="flex-col items-start gap-0.5 rounded-control px-3 py-2">
                <span className="text-sm text-ink-body">{it.label}</span>
                {it.reason || it.hint ? <span className="text-xs font-normal text-ink-muted">{it.reason ?? it.hint}</span> : null}
              </DropdownMenuItem>
            ))}
          </React.Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function LockNotice({ si }: { si: Opportunity }) {
  const text = si.stage_type !== "open"
      ? `${si.sub_stage_name} on ${si.actual_close_date ? formatDayMonYear(si.actual_close_date) : "—"}: closed opportunities can't be edited, reopened or moved.`
      : si.account_status === "Inactive"
        ? "The account is Inactive: this opportunity cannot progress until it is reactivated."
        : !si.can_edit
          ? "You can view this opportunity but not change it."
          : null;
  if (!text) return null;
  return <p className="mb-4 rounded-card border border-warning-border bg-warning-wash px-4 py-3 text-sm text-warning">{text}</p>;
}

/** Numbered Opportunity stage steps. */
function StageBar({ si }: { si: Opportunity }) {
  const cfg = useConfig().data;
  const arrows = stageArrowsFor(cfg, stageById(cfg, si.sub_stage_id), si.flow_id);
  const steps = arrows;
  if (!steps.length) return <p className="border-b border-line px-6 py-4 text-sm text-ink-muted">{cfg ? si.sub_stage_name : "Loading…"}</p>;
  return (
    <div className="overflow-x-auto border-b border-line">
      <div style={{ minWidth: steps.length * 88 }}>
        <StageSteps stages={steps} currentId={si.sub_stage_id} />
      </div>
    </div>
  );
}

function daysBetween(fromIso: string, toIso: string): number {
  const day = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
  return Math.max(0, Math.round((day(toIso) - day(fromIso)) / 86_400_000));
}

/** Why an open record needs attention, as pills (same rule as the list; "open N days" is left to the facts). */
function attentionReasons(si: Opportunity, today: string): string[] {
  if (!si.needs_attention || si.stage_type !== "open") return [];
  const out: string[] = [];
  if (!si.next_step) out.push("No next step");
  if (si.next_follow_up_date && si.next_follow_up_date < today) out.push("Follow-up overdue");
  if (si.expected_close_date && si.expected_close_date < today) out.push("Close date passed");
  if (si.days_in_stage > 30) out.push(`${si.days_in_stage} days in stage`);
  return out;
}

function Fact({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex min-w-0 flex-[1_1_0] flex-col", className)}>
      <small className="text-xs text-ink-muted">{label}</small>
      <b className="mt-auto pt-1 text-lg font-semibold text-ink tabular-nums">{children}</b>
    </div>
  );
}

/** The summary bar's key facts (read-only); the Edit page shows the same row. */
export function Facts({ si }: { si: Opportunity }) {
  const closed = si.stage_type !== "open";
  const today = todayIso();
  const end = si.actual_close_date ?? today;
  const age = daysBetween(si.created_at, end);
  const foreign = si.currency !== REPORTING_CURRENCY;
  const passed = !closed && !!si.expected_close_date && si.expected_close_date < today;
  const why = attentionReasons(si, today);
  return (
    <div className="flex flex-wrap items-stretch gap-x-6 gap-y-3 px-6 pt-[18px] pb-5">
      <div className="flex min-w-[180px] flex-[1.8_1_0] flex-col">
        <small className="text-xs text-ink-muted">Value</small>
        <b className="mt-auto pt-1 text-3xl leading-[1.1] font-normal tracking-[-.02em] whitespace-nowrap text-ink tabular-nums">
          {formatMoney(si.estimated_value, si.currency)}
          {foreign ? <em className="ml-1.5 text-sm tracking-normal text-ink-muted not-italic">{formatMoney(si.estimated_value_usd)}</em> : null}
        </b>
      </div>
      <Fact label="Probability">
        <span title={si.probability_overridden ? `Override: ${si.probability_justification ?? ""}` : "Sub-stage default"}>
          {si.probability}%{si.probability_overridden ? <span className="ml-1 text-xs font-normal text-ink-muted">override</span> : null}
        </span>
      </Fact>
      <Fact label="Funnel code">{si.funnel_code ?? "—"}</Fact>
      <Fact label={closed ? "Closed" : "Expected close"}>
        {closed ? (
          si.actual_close_date ? formatDayMonYear(si.actual_close_date) : "—"
        ) : si.expected_close_date ? (
          <span className={cn(passed && "text-danger")}>{formatDayMonYear(si.expected_close_date)}</span>
        ) : (
          <span className="text-warning">Not set</span>
        )}
      </Fact>
      <Fact label="Created">{formatDayMonYear(si.created_at)}</Fact>
      <Fact label={closed ? "Took" : "Open for"}>
        {age} {age === 1 ? "day" : "days"}
      </Fact>
      {why.length ? (
        <div className="flex basis-full flex-wrap items-center gap-1.5 text-xs text-ink-muted">
          Needs attention
          {why.map((w) => (
            <span key={w} className="inline-flex h-[22px] items-center rounded-sm bg-danger-soft px-2 text-xs font-medium text-danger">
              {w}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

