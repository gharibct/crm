"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRightLeft, Copy, Pause, Pencil, Play, Plus, XCircle } from "lucide-react";

import { ActivityTimeline } from "@/components/activities/activity-timeline";
import { AttachmentsPanel } from "@/components/attachments/attachments-panel";
import { EmptyState } from "@/components/forms/empty-state";
import { StatusBadge } from "@/components/forms/status-badge";
import { OrderList } from "@/components/orders/order-list";
import { HistoryPanel } from "@/components/shared/history-panel";
import { Card, InfoList, KpiRow, KpiTile, LoadingState, PageShell, ScreenState, StageBadge, Tabs } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { TaskList } from "@/components/tasks/task-list";
import { Button } from "@/components/ui/button";
import { MAIN_STATUSES, stagesOf, useConfig } from "@/lib/api/config";
import { useInitiative, useInitiativeHistory, type Initiative } from "@/lib/api/initiatives";
import { classificationValueName, useSalesStructure } from "@/lib/api/sales-structure";
import { formatDayMonYear } from "@/lib/format-date";
import { REPORTING_CURRENCY, formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { InitiativeContactsEditor } from "./initiative-contacts-editor";
import { InitiativeFormDrawer } from "./initiative-form-drawer";
import { LifecycleDialog, type LifecycleAction } from "./lifecycle-dialogs";
import { LineItemsEditor } from "./line-items-editor";

type Tab = "overview" | "lines" | "contacts" | "activities" | "tasks" | "orders" | "history" | "audit" | "files";

/** Sales Initiative Detail and 360°: header, stage path, every related record. */
export function InitiativeDetailView({ id }: { id: string }) {
  const query = useInitiative(id);
  if (query.isLoading) return <ScreenState><LoadingState /></ScreenState>;
  if (query.isError || !query.data) return <ScreenState><QueryErrorState error={query.error} onRetry={() => query.refetch()} /></ScreenState>;
  return <Detail si={query.data} />;
}

function Detail({ si }: { si: Initiative }) {
  const router = useRouter();
  const structure = useSalesStructure().data;
  const [tab, setTab] = React.useState<Tab>("overview");
  const [editing, setEditing] = React.useState(false);
  const [action, setAction] = React.useState<LifecycleAction | null>(null);
  const [presetStage, setPresetStage] = React.useState<string | undefined>();
  const workable = si.is_open && si.can_edit && si.account_status !== "Inactive";
  const early = si.main_status !== "Opportunity";
  const lock = !si.is_open
    ? si.disposition
      ? `Discontinued (${si.disposition}) on ${si.disposition_date ? formatDayMonYear(si.disposition_date) : "—"}: read-only.`
      : `${si.sub_stage_name} on ${si.actual_close_date ? formatDayMonYear(si.actual_close_date) : "—"}: closed initiatives cannot be reopened.`
    : si.account_status === "Inactive"
      ? "The account is Inactive: this initiative cannot progress until it is reactivated."
      : !si.can_edit
        ? "You can view this initiative but not change it."
        : null;
  const open = (a: LifecycleAction, stageId?: string) => {
    setPresetStage(stageId);
    setAction(a);
  };

  return (
    <PageShell
      crumbs={[{ label: "Sales Initiatives", href: "/initiatives" }, { label: si.code }]}
      title={
        <span className="flex flex-wrap items-center gap-2">
          {si.name}
          <StatusBadge value={si.main_status} size="lg" />
          {si.on_hold ? <StatusBadge value="On Hold" size="lg" /> : null}
          {si.disposition ? <StatusBadge value={si.disposition} size="lg" /> : null}
        </span>
      }
      subtitle={
        <>
          {si.code} · <Link href={`/accounts/${si.account_id}`} className="hover:underline">{si.account_name}</Link> · {si.owner_name}
          {si.sales_team_name ? ` · ${si.sales_team_name}` : ""}
          {si.origin_code ? (
            <>
              {" · "}
              {si.origin_type === "Split" ? "Split from " : "Follow-on of "}
              <Link href={`/initiatives/${si.origin_initiative_id}`} className="hover:underline">{si.origin_code}</Link>
            </>
          ) : null}
        </>
      }
      actions={
        <>
          <Button variant="outline" onClick={() => setEditing(true)} disabled={!si.can_edit}>
            <Pencil className="size-4" /> Edit
          </Button>
          <Button onClick={() => open("transition")} disabled={!workable || si.on_hold} title={si.on_hold ? "Resume first" : undefined}>
            <ArrowRightLeft className="size-4" /> Change stage
          </Button>
          {si.on_hold ? (
            <Button variant="outline" onClick={() => open("resume")} disabled={!workable}>
              <Play className="size-4" /> Resume
            </Button>
          ) : (
            <Button variant="outline" onClick={() => open("hold")} disabled={!workable}>
              <Pause className="size-4" /> Hold
            </Button>
          )}
          {early ? (
            <Button variant="outline" onClick={() => open("disposition")} disabled={!workable}>
              <XCircle className="size-4" /> Discontinue
            </Button>
          ) : null}
          <Button variant="outline" onClick={() => open("split")} disabled={!workable}>
            <Copy className="size-4" /> Split / duplicate
          </Button>
          {!si.is_open && si.can_edit ? (
            <Button variant="outline" onClick={() => router.push(`/initiatives?create=1&account=${si.account_id}&account_name=${encodeURIComponent(si.account_name)}&follow_on=${si.id}`)}>
              <Plus className="size-4" /> Follow-on initiative
            </Button>
          ) : null}
        </>
      }
    >
      {lock ? <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">{lock}</p> : null}

      <StagePath si={si} onPick={(stageId) => open("transition", stageId)} enabled={workable && !si.on_hold} />

      <KpiRow>
        <KpiTile tone="blue" label="Estimated value" value={formatMoney(si.estimated_value, si.currency)} sub={si.currency !== REPORTING_CURRENCY ? `${formatMoney(si.estimated_value_usd)} USD` : si.line_item_count ? `${si.line_item_count} line items` : "Provisional"} />
        <KpiTile tone="amber" label="Probability" value={`${si.probability}%`} sub={si.probability_overridden ? `Override: ${si.probability_justification}` : "Sub-Stage default"} />
        <KpiTile tone="violet" label="Weighted value" value={formatMoney(si.weighted_value, si.currency)} sub={si.is_pipeline ? "In the active pipeline" : "Not in the active pipeline"} />
        <KpiTile tone="slate" label="In current stage" value={`${si.days_in_stage} days`} sub={`Since ${formatDayMonYear(si.stage_effective_date)}`} />
      </KpiRow>

      <Tabs<Tab>
        tabs={[
          { id: "overview", label: "Overview" },
          { id: "lines", label: "Line items", count: si.line_item_count },
          { id: "contacts", label: "Contacts" },
          { id: "activities", label: "Activities" },
          { id: "tasks", label: "Tasks" },
          { id: "orders", label: "Orders" },
          { id: "history", label: "Stage history" },
          { id: "audit", label: "Audit" },
          { id: "files", label: "Attachments" },
        ]}
        active={tab}
        onChange={setTab}
      />

      {tab === "overview" ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Engagement">
            <InfoList
              rows={[
                ["Main Status · Sub-Stage", <span key="s" className="flex items-center gap-2">{si.main_status} <StageBadge name={si.sub_stage_name} color={si.stage_color} /></span>],
                ["Funnel code", si.funnel_code],
                ["Expected close", si.expected_close_date ? formatDayMonYear(si.expected_close_date) : null],
                ["Actual close", si.actual_close_date ? formatDayMonYear(si.actual_close_date) : null],
                ["Next step", si.next_step],
                ["Next follow-up", si.next_follow_up_date ? formatDayMonYear(si.next_follow_up_date) : null],
                ["Lead Type", si.lead_type],
                ["Lead Source", si.lead_source],
                ["Business Category", si.business_category],
                ["Geography / Region", [si.geography_name, si.region_name].filter(Boolean).join(" › ")],
                ["Created", `${formatDayMonYear(si.created_at)} by ${si.created_by_name}`],
                ["Last modified", `${formatDayMonYear(si.updated_at)} by ${si.updated_by_name}`],
              ]}
            />
          </Card>
          <Card title="Qualification (BANT)">
            <InfoList
              rows={[
                ["Need / requirement", si.bant_need],
                ["Budget", si.bant_budget],
                ["Authority", si.bant_authority],
                ["Timeline", si.bant_timeline],
                ["Qualification remarks", si.qualification_remarks],
              ]}
            />
          </Card>
          <Card title="Classifications">
            <InfoList rows={(structure?.classifications ?? []).filter((c) => c.is_active || si.classifications[c.id]).map((c) => [c.name, si.classifications[c.id] ? classificationValueName(structure, si.classifications[c.id]) : null])} />
          </Card>
          <Card title="Team">
            <InfoList
              rows={[
                ["Sales Owner", si.owner_name],
                ["Accountable Sales Team", si.sales_team_name],
                ["Contributors", si.contributors.length ? si.contributors.map((c) => `${c.user_name} (${c.role})`).join(", ") : null],
              ]}
            />
          </Card>
          {si.on_hold || si.loss_reason || si.closure_remarks || si.description ? (
            <Card title="Notes & outcome" className="lg:col-span-2">
              <InfoList
                rows={[
                  ...(si.on_hold ? ([["Hold", `${si.hold_reason}: ${si.hold_remarks ?? ""}${si.hold_resume_date ? ` (resume ${formatDayMonYear(si.hold_resume_date)})` : ""}`]] as [string, React.ReactNode][]) : []),
                  ...(si.loss_reason ? ([["Loss Reason", si.loss_reason]] as [string, React.ReactNode][]) : []),
                  ...(si.disposition_remarks ? ([["Disposition remarks", si.disposition_remarks]] as [string, React.ReactNode][]) : []),
                  ["Closure remarks", si.closure_remarks],
                  ["Description", si.description],
                ]}
              />
            </Card>
          ) : null}
        </div>
      ) : null}
      {tab === "lines" ? <Card><LineItemsEditor si={si} editable={workable} /></Card> : null}
      {tab === "contacts" ? <Card><InitiativeContactsEditor si={si} editable={workable} /></Card> : null}
      {tab === "activities" ? (
        <ActivityTimeline filter={{ initiative_id: si.id }} preset={{ context_type: "initiative", initiative_id: si.id, initiative_label: `${si.code} · ${si.name}` }} canLog={si.account_status === "Approved"} />
      ) : null}
      {tab === "tasks" ? <TaskList filter={{ initiative_id: si.id, view: "all" }} preset={{ initiative_id: si.id, initiative_label: `${si.code} · ${si.name}` }} /> : null}
      {tab === "orders" ? (
        <OrderList filter={{ initiative_id: si.id }} preset={{ initiative_id: si.id, initiative_label: `${si.code} · ${si.name}` }} canCreate={si.stage_type === "won"} />
      ) : null}
      {tab === "history" ? <StageHistory id={si.id} /> : null}
      {tab === "audit" ? <HistoryPanel entityType="initiative" entityId={si.id} /> : null}
      {tab === "files" ? <Card><AttachmentsPanel entityType="initiative" entityId={si.id} /></Card> : null}

      <InitiativeFormDrawer open={editing} si={si} onClose={() => setEditing(false)} />
      <LifecycleDialog si={si} action={action} presetStage={presetStage} onClose={() => setAction(null)} onSplit={(created) => router.push(`/initiatives/${created.id}`)} />
    </PageShell>
  );
}

function StagePath({ si, onPick, enabled }: { si: Initiative; onPick: (stageId: string) => void; enabled: boolean }) {
  const cfg = useConfig().data;
  return (
    <div className="mb-6 grid gap-3 lg:grid-cols-3">
      {MAIN_STATUSES.map((status) => (
        <div key={status} className={cn("rounded-xl border bg-white p-3", status === si.main_status ? "border-link" : "border-slate-200")}>
          <div className="mb-2 text-xs font-bold tracking-wide text-slate-500 uppercase">{status}</div>
          <div className="flex flex-wrap gap-1.5">
            {stagesOf(cfg, status).map((s) => {
              const current = s.id === si.sub_stage_id;
              return (
                <button
                  key={s.id}
                  type="button"
                  disabled={!enabled || current}
                  onClick={() => onPick(s.id)}
                  className={cn(
                    "rounded-full border px-2.5 py-1 text-xs font-semibold",
                    current ? "border-link bg-info-soft text-brand" : "border-slate-200 text-slate-600 enabled:hover:border-slate-400 disabled:opacity-60"
                  )}
                >
                  {s.name}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

function StageHistory({ id }: { id: string }) {
  const history = useInitiativeHistory(id);
  if (history.isLoading) return <LoadingState />;
  if (history.isError) return <QueryErrorState error={history.error} onRetry={() => history.refetch()} />;
  const rows = history.data ?? [];
  if (!rows.length) return <EmptyState>No stage changes yet.</EmptyState>;
  return (
    <Card>
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-slate-500 uppercase">
          <tr>
            <th className="py-2">Effective</th><th>From</th><th>To</th><th className="text-right">Prob.</th><th>Remarks</th><th>By</th><th>Recorded</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((h) => (
            <tr key={h.id} className={h.inherited ? "text-slate-500" : undefined}>
              <td className="py-2 whitespace-nowrap">{formatDayMonYear(h.effective_date)}</td>
              <td>{h.from_main_status ? `${h.from_main_status} · ${h.from_sub_stage}` : "—"}</td>
              <td>
                {h.to_main_status} · {h.to_sub_stage}
                {h.is_backward ? <span className="ml-1 text-xs font-semibold text-amber-700">(backward)</span> : null}
              </td>
              <td className="text-right tabular-nums">{h.probability}%</td>
              <td>{h.remarks ?? "—"}{h.inherited ? <span className="ml-1 text-xs">(before split)</span> : null}</td>
              <td>{h.changed_by_name}</td>
              <td className="whitespace-nowrap">{formatDayMonYear(h.recorded_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
