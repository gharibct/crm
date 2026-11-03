"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRightLeft, Copy, Link2, MoreHorizontal, Pause, Pencil, Play, Plus, Receipt, XCircle } from "lucide-react";
import { toast } from "sonner";

import { ActivityTimelineCards } from "@/components/activities/activity-timeline-cards";
import { AttachmentsPanel } from "@/components/attachments/attachments-panel";
import { GatedButton } from "@/components/forms/gated-button";
import { StatusBadge } from "@/components/forms/status-badge";
import { OrderFormDrawer } from "@/components/orders/order-form-drawer";
import { LoadingState, PageShell, ScreenState, Tabs } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { StageArrowBar, stageArrowsFor } from "@/components/shared/stage-arrow-bar";
import { MainStatusBadge, SubStageBadge } from "@/components/shared/stage-badges";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { stageById, useConfig } from "@/lib/api/config";
import { useInitiative, type Initiative } from "@/lib/api/initiatives";
import { formatDayMonYear } from "@/lib/format-date";
import { REPORTING_CURRENCY, formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { initiativeActionReasons, type ActionReasons } from "./initiative-actions";
import { InitiativeBuyingCommittee } from "./initiative-buying-committee";
import { InitiativeOverview } from "./initiative-overview";
import { InitiativeSidePanel } from "./initiative-side-panel";
import { InitiativeStageHistory } from "./initiative-stage-history";
import { InitiativeTasks } from "./initiative-tasks";
import { LifecycleDialog, type LifecycleAction } from "./lifecycle-dialogs";
import { LineItemsEditor } from "./line-items-editor";

// Orders and Audit tabs removed (decision 2026-11-03, redesign): won records link to
// their orders from Overview; initiative audit rows have no UI on this page.
type Tab = "overview" | "lines" | "contacts" | "activities" | "tasks" | "history" | "files";

/** Sales Initiative detail (redesign 2026-11): header, compact stage bar, facts row,
 *  tabs, and a right column with Next steps, Account and Team. */
const TABS: Tab[] = ["overview", "lines", "contacts", "activities", "tasks", "history", "files"];

export function InitiativeDetailView({ id, initialTab, initialAction }: { id: string; initialTab?: string; initialAction?: string }) {
  const query = useInitiative(id);
  if (query.isLoading) return <ScreenState><LoadingState /></ScreenState>;
  if (query.isError || !query.data) return <ScreenState><QueryErrorState error={query.error} onRetry={() => query.refetch()} /></ScreenState>;
  return <Detail si={query.data} initialTab={TABS.find((t) => t === initialTab)} openChangeStage={initialAction === "change-stage"} />;
}

function Detail({ si, initialTab, openChangeStage = false }: { si: Initiative; initialTab?: Tab; openChangeStage?: boolean }) {
  const router = useRouter();
  // ?tab=lines opens a tab directly (e.g. "Create & add line items" on the New page).
  const [tab, setTab] = React.useState<Tab>(initialTab ?? "overview");
  const [ordering, setOrdering] = React.useState(false);
  const reasons = initiativeActionReasons(si);
  // ?action=change-stage (the Edit page's Change stage link) opens the dialog when allowed.
  const [action, setAction] = React.useState<LifecycleAction | null>(openChangeStage && reasons.changeStage === null ? "transition" : null);
  const [presetStage, setPresetStage] = React.useState<string | undefined>();
  const toEdit = () => router.push(`/initiatives/${si.id}/edit`);

  const open = (a: LifecycleAction, stageId?: string) => {
    setPresetStage(stageId);
    setAction(a);
  };
  const followOn = () =>
    router.push(`/initiatives/new?account=${si.account_id}&account_name=${encodeURIComponent(si.account_name)}&follow_on=${si.id}`);

  return (
    <PageShell
      crumbs={[{ label: "Sales Initiatives", href: "/initiatives" }, { label: si.code }]}
      title={<Title si={si} />}
      subtitle={<Subtitle si={si} />}
      actions={
        <>
          <GatedButton reason={reasons.edit} variant="outline" size="lg" onClick={toEdit}>
            <Pencil className="size-4" /> Edit
          </GatedButton>
          <GatedButton reason={reasons.changeStage} size="lg" onClick={() => open("transition")}>
            <ArrowRightLeft className="size-4" /> Change stage
          </GatedButton>
          <GatedButton reason={reasons.createOrder} variant="outline" size="lg" onClick={() => setOrdering(true)}>
            <Receipt className="size-4" /> Create customer order
          </GatedButton>
          <GatedButton reason={reasons.followOn} variant="outline" size="lg" onClick={followOn}>
            <Plus className="size-4" /> Follow-on initiative
          </GatedButton>
          <MoreActions si={si} reasons={reasons} onAction={open} />
        </>
      }
    >
      <LockNotice si={si} />

      <div className="flex flex-col gap-3.5">
        <StageBar si={si} onShowHistory={() => setTab("history")} />
        <Facts si={si} />

        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="flex min-w-0 flex-col gap-3.5">
            <Tabs<Tab>
              variant="pill"
              tabs={[
                { id: "overview", label: "Overview" },
                { id: "lines", label: "Line items", count: si.line_item_count },
                { id: "contacts", label: "Contacts" },
                { id: "activities", label: "Activities" },
                { id: "tasks", label: "Tasks" },
                { id: "history", label: "Stage history" },
                { id: "files", label: "Attachments" },
              ]}
              active={tab}
              onChange={setTab}
            />
            {tab === "overview" ? <InitiativeOverview si={si} onShowLines={() => setTab("lines")} /> : null}
            {tab === "lines" ? <LineItemsEditor si={si} lockReason={reasons.lineItems} /> : null}
            {tab === "contacts" ? (
              <InitiativeBuyingCommittee
                si={si}
                lockReason={reasons.contacts}
                logReason={si.account_status === "Approved" ? null : "Activities can be logged only on Approved accounts."}
              />
            ) : null}
            {tab === "activities" ? (
              <ActivityTimelineCards
                filter={{ initiative_id: si.id }}
                preset={{ context_type: "initiative", initiative_id: si.id, initiative_label: `${si.code} · ${si.name}` }}
                logReason={si.account_status === "Approved" ? null : "Activities can be logged only on Approved accounts."}
                description="Calls, emails, meetings and notes on this initiative"
              />
            ) : null}
            {tab === "tasks" ? <InitiativeTasks si={si} /> : null}
            {tab === "history" ? <InitiativeStageHistory id={si.id} /> : null}
            {tab === "files" ? (
              <AttachmentsPanel variant="full" entityType="initiative" entityId={si.id} description="Proposals, contracts and qualification documents" />
            ) : null}
          </div>

          <InitiativeSidePanel
            si={si}
            reasons={reasons}
            onEdit={toEdit}
            onMoveTo={(stageId) => open("transition", stageId)}
            onCreateOrder={() => setOrdering(true)}
          />
        </div>
      </div>

      <OrderFormDrawer
        open={ordering}
        order={null}
        preset={{ initiative_id: si.id, initiative_label: `${si.code} · ${si.name}`, account_id: si.account_id, account_name: si.account_name }}
        onClose={() => setOrdering(false)}
      />
      <LifecycleDialog si={si} action={action} presetStage={presetStage} onClose={() => setAction(null)} onSplit={(created) => router.push(`/initiatives/${created.id}`)} />
    </PageShell>
  );
}

function Title({ si }: { si: Initiative }) {
  const badge = "px-2.5 py-0.5 text-xs";
  return (
    <span className="flex flex-wrap items-center gap-2.5">
      {si.name}
      {si.stage_type === "open" ? (
        <>
          <MainStatusBadge status={si.main_status} className={badge} />
          <SubStageBadge name={si.sub_stage_name} className={badge} />
        </>
      ) : (
        <SubStageBadge name={si.sub_stage_name} stageType={si.stage_type} className={badge} />
      )}
      {si.on_hold ? <StatusBadge value="On Hold" /> : null}
      {si.disposition ? <StatusBadge value={si.disposition} /> : null}
    </span>
  );
}

function Subtitle({ si }: { si: Initiative }) {
  const area = [si.geography_name, si.region_name].filter(Boolean).join(" › ");
  return (
    <span className="flex flex-wrap gap-x-3.5 gap-y-0.5">
      <Link href={`/accounts/${si.account_id}`} className="font-semibold text-link hover:underline">
        {si.account_name}
      </Link>
      <span>
        {si.owner_name}
        {si.sales_team_name ? ` · ${si.sales_team_name}` : ""}
      </span>
      {area ? <span>{area}</span> : null}
      {si.origin_code ? (
        <span>
          {si.origin_type === "Split" ? "Split from " : "Follow-on of "}
          <Link href={`/initiatives/${si.origin_initiative_id}`} className="hover:underline">
            {si.origin_code}
          </Link>
        </span>
      ) : null}
    </span>
  );
}

/** ⋯ menu: Hold / Resume, Discontinue, Split, Copy link. Unavailable items stay listed,
 *  disabled, with their reason underneath (menu items can't show a hover title). */
function MoreActions({
  si,
  reasons,
  onAction,
}: {
  si: Initiative;
  reasons: ActionReasons;
  onAction: (a: LifecycleAction) => void;
}) {
  const copyLink = () => {
    navigator.clipboard.writeText(window.location.href).then(
      () => toast.success("Link copied."),
      () => toast.error("Couldn't copy the link.")
    );
  };
  const items: { key: string; label: string; icon: React.ReactNode; reason: string | null; run: () => void }[] = [
    si.on_hold
      ? { key: "resume", label: "Resume", icon: <Play className="size-4" />, reason: reasons.resume, run: () => onAction("resume") }
      : { key: "hold", label: "Hold", icon: <Pause className="size-4" />, reason: reasons.hold, run: () => onAction("hold") },
    { key: "discontinue", label: "Discontinue", icon: <XCircle className="size-4" />, reason: reasons.discontinue, run: () => onAction("disposition") },
    { key: "split", label: "Split / duplicate", icon: <Copy className="size-4" />, reason: reasons.split, run: () => onAction("split") },
    { key: "copy", label: "Copy link", icon: <Link2 className="size-4" />, reason: null, run: copyLink },
  ];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="icon-lg" aria-label="More actions">
          <MoreHorizontal className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-72">
        {items.map((it) => (
          <DropdownMenuItem key={it.key} disabled={!!it.reason} onSelect={it.run} className="flex-col items-start gap-0.5">
            <span className="flex items-center gap-2">
              {it.icon}
              {it.label}
            </span>
            {it.reason ? <span className="pl-6 text-xs font-normal text-ink-muted">{it.reason}</span> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function LockNotice({ si }: { si: Initiative }) {
  const text = si.disposition
    ? `Discontinued (${si.disposition}) on ${si.disposition_date ? formatDayMonYear(si.disposition_date) : "—"}: read-only.`
    : si.stage_type !== "open"
      ? `${si.sub_stage_name} on ${si.actual_close_date ? formatDayMonYear(si.actual_close_date) : "—"}: closed initiatives can't be edited, reopened or moved.`
      : si.account_status === "Inactive"
        ? "The account is Inactive: this initiative cannot progress until it is reactivated."
        : !si.can_edit
          ? "You can view this initiative but not change it."
          : null;
  if (!text) return null;
  return <p className="mb-3.5 rounded-lg border border-warning-border bg-warning-wash p-3 text-sm text-warning">{text}</p>;
}

/** Compact stage bar: only the current Main Status's sub-stages. */
function StageBar({ si, onShowHistory }: { si: Initiative; onShowHistory: () => void }) {
  const cfg = useConfig().data;
  const arrows = stageArrowsFor(cfg, stageById(cfg, si.sub_stage_id));
  const position = arrows.findIndex((a) => a.id === si.sub_stage_id);
  const count =
    si.stage_type === "won" ? "Closed won" : si.stage_type === "lost" ? "Closed lost" : position >= 0 ? `Stage ${position + 1} of ${arrows.length}` : "";
  return (
    <section aria-label="Stage" className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface px-3 py-2.5">
      <div className="flex flex-none items-center gap-2">
        <MainStatusBadge status={si.main_status} className="rounded-md px-2.5 py-1 text-xs font-bold tracking-wide uppercase" />
        <span className="text-xs whitespace-nowrap text-ink-muted tabular-nums">{count}</span>
      </div>
      <div className="min-w-0 flex-[1_1_520px] overflow-x-auto">
        {arrows.length ? (
          // ~96px per stage keeps names readable; the strip scrolls on narrow screens.
          <div style={{ minWidth: arrows.length * 96 }}>
            <StageArrowBar stages={arrows} currentId={si.sub_stage_id} />
          </div>
        ) : (
          <span className="text-sm text-ink-muted">{cfg ? si.sub_stage_name : "Loading…"}</span>
        )}
      </div>
      <button type="button" onClick={onShowHistory} className="flex-none px-1 text-sm font-semibold text-link hover:underline">
        History
      </button>
    </section>
  );
}

function daysBetween(fromIso: string, toIso: string): number {
  const day = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
  return Math.max(0, Math.round((day(toIso) - day(fromIso)) / 86_400_000));
}

function Facts({ si }: { si: Initiative }) {
  const closed = si.stage_type !== "open";
  const today = new Date().toISOString().slice(0, 10);
  const end = si.actual_close_date ?? si.disposition_date ?? today;
  const age = daysBetween(si.created_at, end);
  const foreign = si.currency !== REPORTING_CURRENCY;
  const strong = "font-semibold text-ink";
  return (
    <div className="flex flex-wrap gap-x-5.5 gap-y-1.5 px-1 text-sm text-ink-muted tabular-nums">
      <span>
        Value <b className={cn(strong, "text-[15px]")}>{formatMoney(si.estimated_value, si.currency)}</b>
        {foreign ? ` (${formatMoney(si.estimated_value_usd)})` : ""}
      </span>
      <span title={si.probability_overridden ? `Override: ${si.probability_justification ?? ""}` : "Sub-stage default"}>
        Probability <b className={strong}>{si.probability}%</b>
        {si.probability_overridden ? " (override)" : ""}
      </span>
      <span>
        Funnel code <b className={strong}>{si.funnel_code ?? "—"}</b>
      </span>
      {closed ? (
        <span>
          Closed <b className={strong}>{si.actual_close_date ? formatDayMonYear(si.actual_close_date) : "—"}</b>
        </span>
      ) : (
        <span>
          Expected close{" "}
          {si.expected_close_date ? <b className={strong}>{formatDayMonYear(si.expected_close_date)}</b> : <b className="font-semibold text-warning">Not set</b>}
        </span>
      )}
      <span>
        Created <b className={strong}>{formatDayMonYear(si.created_at)}</b>
      </span>
      <span>
        {closed ? "Sales cycle" : "Open for"} <b className={strong}>{age} {age === 1 ? "day" : "days"}</b>
      </span>
    </div>
  );
}
