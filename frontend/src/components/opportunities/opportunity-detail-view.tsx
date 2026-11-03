"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRightLeft, Check, Lock, Pencil, Trophy, XCircle } from "lucide-react";

import { RecordActivities } from "@/components/activities/activity-timeline";
import { AttachmentsPanel } from "@/components/attachments/attachments-panel";
import { Card, InfoList, LoadingState, PageShell, ScreenState, StageBadge, Tabs } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { RecordTasks } from "@/components/tasks/task-list";
import { Button } from "@/components/ui/button";
import { activeDimensions, dimensionValueLabel, lookupLabel, stageById, todayIso, useConfig } from "@/lib/api/config";
import { useLead, useInterest } from "@/lib/api/leads";
import { opportunitiesHref, useOpportunity, useStageHistory, type Opportunity } from "@/lib/api/opportunities";
import { unitPathLabel, useOrgUnits } from "@/lib/api/org";
import { formatDayMonYear } from "@/lib/format-date";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { OpportunityFormDrawer } from "./opportunity-form-drawer";
import { StageChangeDialog } from "./stage-change-dialog";

const DAY = 86_400_000;
const daysBetween = (from: string, to: string) =>
  Math.max(0, Math.round((new Date(to.slice(0, 10)).getTime() - new Date(from.slice(0, 10)).getTime()) / DAY));

type Tab = "overview" | "activities" | "tasks" | "history" | "files";

export function OpportunityDetailView({ id }: { id: string }) {
  const query = useOpportunity(id);
  const [tab, setTab] = React.useState<Tab>("overview");
  const [editing, setEditing] = React.useState(false);
  const [stageTo, setStageTo] = React.useState<string | null>(null);

  if (query.isError)
    return (
      <ScreenState>
        <QueryErrorState error={query.error} onRetry={() => query.refetch()} />
      </ScreenState>
    );
  if (query.isPending)
    return (
      <ScreenState>
        <LoadingState label="Loading opportunity…" />
      </ScreenState>
    );
  const opp = query.data;

  return (
    <PageShell
      crumbs={[{ label: "Home", href: "/dashboard" }, { label: "Opportunities", href: "/opportunities" }, { label: opp.code }]}
      title={
        <span className="flex flex-wrap items-center gap-2">
          {opp.name} <StageBadge name={opp.stage_name} color={opp.stage_color} />
          {opp.stage_type !== "open" ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">
              <Lock className="size-3" /> Locked
            </span>
          ) : null}
        </span>
      }
      subtitle={
        <>
          <span className="font-mono">{opp.code}</span> ·{" "}
          <Link href={`/accounts/${opp.account_id}`} className="font-semibold text-[#1a6fc4] hover:underline">
            {opp.account_name}
          </Link>{" "}
          · {opp.owner_name} · {opp.org_unit_name}
        </>
      }
      actions={<HeaderActions opp={opp} onEdit={() => setEditing(true)} onStage={setStageTo} />}
    >
      <StagePath opp={opp} onStage={setStageTo} />
      <Metrics opp={opp} />

      <div className="grid gap-6 xl:grid-cols-12">
        <div className="min-w-0 xl:col-span-8">
          <Tabs<Tab>
            tabs={[
              { id: "overview", label: "Overview" },
              { id: "activities", label: "Activities" },
              { id: "tasks", label: "Tasks" },
              { id: "history", label: "Stage history" },
              { id: "files", label: "Attachments" },
            ]}
            active={tab}
            onChange={setTab}
          />
          {tab === "overview" ? <Overview opp={opp} /> : null}
          {tab === "activities" ? (
            <RecordActivities
              query={{ contextType: "opportunity", contextId: opp.id }}
              preset={{ contextType: "opportunity", contextId: opp.id, label: `${opp.code} · ${opp.name}` }}
            />
          ) : null}
          {tab === "tasks" ? <RecordTasks contextType="opportunity" contextId={opp.id} label={`${opp.code} · ${opp.name}`} /> : null}
          {tab === "history" ? <History opp={opp} /> : null}
          {tab === "files" ? (
            <Card>
              <AttachmentsPanel entityType="opportunity" entityId={opp.id} readOnly={!opp.can_edit} />
            </Card>
          ) : null}
        </div>
        <div className="space-y-5 xl:col-span-4">
          <DimensionsCard opp={opp} />
          <Card title="Deal team" bodyClassName="p-2">
            <Person name={opp.owner_name} role="Primary owner" />
            {opp.contributors.map((c) => (
              <Person key={c.user_id} name={c.user_name ?? ""} role={c.role} />
            ))}
            {!opp.contributors.length ? <p className="px-3 py-2 text-xs text-slate-400">No contributors yet.</p> : null}
          </Card>
          <Origin opp={opp} />
          <Card title="Timeline" bodyClassName="p-0">
            <dl className="divide-y divide-slate-100 text-sm">
              <Row label="Created" value={formatDayMonYear(opp.created_at)} />
              <Row label="Deal age" value={`${daysBetween(opp.created_at, opp.closed_date ?? todayIso())} days`} />
              <Row label="Last updated" value={formatDayMonYear(opp.updated_at)} />
            </dl>
          </Card>
        </div>
      </div>

      <OpportunityFormDrawer open={editing} opp={opp} onClose={() => setEditing(false)} />
      <StageChangeDialog opp={stageTo !== null ? opp : null} toStageId={stageTo || undefined} onClose={() => setStageTo(null)} />
    </PageShell>
  );
}

function HeaderActions({ opp, onEdit, onStage }: { opp: Opportunity; onEdit: () => void; onStage: (id: string) => void }) {
  const config = useConfig();
  const stages = (config.data?.stages ?? []).filter((s) => s.is_active);
  const won = stages.find((s) => s.stage_type === "won");
  const lost = stages.find((s) => s.stage_type === "lost");
  const why = opp.can_edit ? undefined : "You can view this deal but not change it";
  return (
    <>
      <Button variant="outline" onClick={onEdit} disabled={!opp.can_edit} title={why}>
        <Pencil className="size-4" /> Edit
      </Button>
      {opp.stage_type === "open" ? (
        <>
          <Button variant="outline" onClick={() => onStage("")} disabled={!opp.can_edit} title={why}>
            <ArrowRightLeft className="size-4" /> Change stage
          </Button>
          {lost ? (
            <Button variant="destructive" onClick={() => onStage(lost.id)} disabled={!opp.can_edit} title={why}>
              <XCircle className="size-4" /> Mark lost
            </Button>
          ) : null}
          {won ? (
            <Button onClick={() => onStage(won.id)} disabled={!opp.can_edit} title={why}>
              <Trophy className="size-4" /> Mark won
            </Button>
          ) : null}
        </>
      ) : null}
    </>
  );
}

function StagePath({ opp, onStage }: { opp: Opportunity; onStage: (id: string) => void }) {
  const config = useConfig();
  const current = stageById(config.data, opp.stage_id);
  const stages = (config.data?.stages ?? []).filter((s) => s.is_active);
  const closed = opp.stage_type !== "open";
  const path = [...stages.filter((s) => s.stage_type === "open"), ...(closed ? stages.filter((s) => s.id === opp.stage_id) : stages.filter((s) => s.stage_type === "won"))];
  return (
    <div className="mb-5 flex overflow-hidden rounded-lg">
      {path.map((s) => {
        const isCurrent = s.id === opp.stage_id;
        const reached = isCurrent || (current ? s.sort_order < current.sort_order : false);
        const clickable = !closed && !isCurrent && opp.can_edit;
        return (
          <button
            key={s.id}
            type="button"
            disabled={!clickable}
            onClick={() => onStage(s.id)}
            title={clickable ? `Move to ${s.name}` : undefined}
            className={cn(
              "flex h-10 flex-1 items-center justify-center gap-1 border-r-2 border-white text-xs font-semibold transition-colors",
              isCurrent
                ? s.stage_type === "lost"
                  ? "bg-red-600 text-white"
                  : s.stage_type === "won"
                    ? "bg-emerald-600 text-white"
                    : "bg-[#1a4a7a] text-white"
                : reached
                  ? "bg-[#D6E9F8] text-[#205889]"
                  : "bg-slate-100 text-slate-500",
              clickable && "hover:bg-[#bcdaf3]"
            )}
          >
            {reached && !isCurrent ? <Check className="size-3.5" /> : null}
            <span className="truncate">{s.name}</span>
          </button>
        );
      })}
    </div>
  );
}

function Metrics({ opp }: { opp: Opportunity }) {
  const config = useConfig();
  const currency = config.data?.settings.base_currency ?? "INR";
  const closed = opp.stage_type !== "open";
  const date = closed ? opp.closed_date : opp.expected_close_date;
  const daysTo = !closed && date ? Math.round((new Date(date).getTime() - new Date(todayIso()).getTime()) / DAY) : null;
  return (
    <div className="mb-6 grid grid-cols-2 divide-x divide-slate-100 rounded-xl border border-slate-200 bg-white shadow-sm md:grid-cols-4">
      <Metric label="Deal value" value={formatMoney(opp.value_base, currency)} sub={opp.currency !== currency ? `${opp.currency} ${opp.value.toLocaleString()}` : "Single estimated amount"} />
      <Metric label="Win probability" value={`${opp.probability}%`} sub={opp.probability_overridden ? "Overridden" : "Stage default"} />
      <Metric label="Weighted value" value={formatMoney(opp.weighted_base, currency)} sub="Value × probability" />
      <Metric
        label={closed ? "Closed on" : "Expected close"}
        value={date ? formatDayMonYear(date) : "Not set"}
        sub={daysTo === null ? undefined : daysTo < 0 ? `${-daysTo} days overdue` : `in ${daysTo} days`}
        alert={daysTo !== null && daysTo < 0}
      />
    </div>
  );
}

function Metric({ label, value, sub, alert }: { label: string; value: string; sub?: string; alert?: boolean }) {
  return (
    <div className="px-5 py-4">
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className="mt-1 text-xl font-bold text-slate-900 tabular-nums">{value}</div>
      {sub ? <div className={cn("mt-0.5 text-xs", alert ? "font-semibold text-red-600" : "text-slate-500")}>{sub}</div> : null}
    </div>
  );
}

function Overview({ opp }: { opp: Opportunity }) {
  const config = useConfig();
  const units = useOrgUnits();
  const stage = stageById(config.data, opp.stage_id);
  return (
    <div className="space-y-5">
      {opp.stage_type === "lost" ? (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm">
          <div className="font-semibold text-red-800">Lost – {lookupLabel(config.data, opp.loss_reason_id)}</div>
          {opp.loss_notes ? <div className="mt-0.5 text-red-700">{opp.loss_notes}</div> : null}
        </div>
      ) : null}
      {opp.probability_overridden ? (
        <div className="rounded-xl border border-violet-200 bg-violet-50 p-4 text-sm">
          <div className="font-semibold text-violet-800">
            Probability overridden to {opp.probability}% (stage default {stage?.probability ?? "?"}%)
          </div>
          <div className="mt-0.5 text-violet-700">{opp.probability_justification}</div>
        </div>
      ) : null}
      <Card title="Description">
        <p className="text-sm whitespace-pre-wrap text-slate-700">{opp.description || <span className="text-slate-400">No description yet.</span>}</p>
        {opp.remarks ? (
          <>
            <p className="mt-4 mb-1 text-xs font-bold tracking-wider text-slate-400 uppercase">Remarks</p>
            <p className="text-sm whitespace-pre-wrap text-slate-700">{opp.remarks}</p>
          </>
        ) : null}
      </Card>
      <Card title="Details">
        <InfoList
          rows={[
            ["Account", opp.account_name],
            ["Primary owner", opp.owner_name],
            ["Assigned sales org unit", unitPathLabel(units.data ?? [], opp.org_unit_id)],
            ["Currency", opp.currency],
            ["Created", formatDayMonYear(opp.created_at)],
            ["Last updated", formatDayMonYear(opp.updated_at)],
          ]}
        />
      </Card>
    </div>
  );
}

function History({ opp }: { opp: Opportunity }) {
  const config = useConfig();
  const history = useStageHistory(opp.id);
  if (history.isError) return <QueryErrorState error={history.error} onRetry={() => history.refetch()} />;
  if (history.isPending) return <LoadingState />;
  return (
    <Card>
      <ol className="space-y-5">
        {[...history.data].reverse().map((h) => {
          const to = stageById(config.data, h.to_stage_id);
          const from = stageById(config.data, h.from_stage_id);
          const backdated = h.effective_date < h.recorded_at.slice(0, 10);
          return (
            <li key={h.id} className="border-l-2 border-slate-100 pl-4">
              <div className="flex flex-wrap items-center gap-2">
                {from ? <StageBadge name={from.name} color={from.color} /> : null}
                {from ? <span className="text-slate-300">→</span> : null}
                {to ? <StageBadge name={to.name} color={to.color} /> : null}
                <span className="text-xs text-slate-500">{h.probability}%</span>
                {backdated ? <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-700">back-dated</span> : null}
              </div>
              <div className="mt-1 text-sm text-slate-700">
                Effective <b>{formatDayMonYear(h.effective_date)}</b> · by {h.changed_by_name || "—"}
              </div>
              <div className="text-xs text-slate-400">Recorded {formatDayMonYear(h.recorded_at)}</div>
              {h.note ? <div className="mt-1.5 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">{h.note}</div> : null}
            </li>
          );
        })}
      </ol>
    </Card>
  );
}

function DimensionsCard({ opp }: { opp: Opportunity }) {
  const config = useConfig();
  return (
    <Card title="Business dimensions" bodyClassName="p-0">
      <dl className="divide-y divide-slate-100">
        {activeDimensions(config.data).map((d) => {
          const valueId = opp.dimensions[d.id];
          return (
            <div key={d.id} className="flex items-center justify-between gap-2 px-5 py-2.5">
              <dt className="text-sm text-slate-500">{d.name}</dt>
              <dd>
                {valueId ? (
                  <Link
                    href={opportunitiesHref({ dims: { [d.id]: valueId } })}
                    title={`All deals with ${d.name} = ${dimensionValueLabel(config.data, valueId)}`}
                    className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700 hover:bg-[#E8F2FC] hover:text-[#1a4a7a]"
                  >
                    {dimensionValueLabel(config.data, valueId)}
                  </Link>
                ) : (
                  <span className="text-xs text-slate-400">Not set</span>
                )}
              </dd>
            </div>
          );
        })}
      </dl>
    </Card>
  );
}

function Origin({ opp }: { opp: Opportunity }) {
  if (!opp.lead_id && !opp.sales_interest_id) return null;
  return (
    <Card title="Origin" bodyClassName="p-2">
      {opp.sales_interest_id ? <InterestLink id={opp.sales_interest_id} /> : null}
      {opp.lead_id ? <LeadLink id={opp.lead_id} /> : null}
    </Card>
  );
}

function InterestLink({ id }: { id: string }) {
  const q = useInterest(id);
  return (
    <Link href={`/interests/${id}`} className="block rounded-lg px-3 py-2 hover:bg-slate-50">
      <span className="block text-xs text-slate-500">Sales interest</span>
      <span className="block text-sm font-semibold text-slate-800">{q.data?.title ?? "…"}</span>
    </Link>
  );
}

function LeadLink({ id }: { id: string }) {
  const q = useLead(id);
  return (
    <Link href={`/leads/${id}`} className="block rounded-lg px-3 py-2 hover:bg-slate-50">
      <span className="block text-xs text-slate-500">Converted lead</span>
      <span className="block text-sm font-semibold text-slate-800">{q.data ? `${q.data.name} · ${q.data.company}` : "…"}</span>
    </Link>
  );
}

function Person({ name, role }: { name: string; role: string }) {
  return (
    <div className="flex items-center gap-3 rounded-lg px-3 py-2">
      <span className="flex size-8 items-center justify-center rounded-full bg-[#E8F2FC] text-xs font-bold text-[#1a4a7a]">
        {name
          .split(" ")
          .map((p) => p[0])
          .slice(0, 2)
          .join("")
          .toUpperCase()}
      </span>
      <div className="min-w-0">
        <div className="truncate text-sm font-semibold text-slate-800">{name}</div>
        <div className="truncate text-xs text-slate-500">{role}</div>
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between px-5 py-2.5">
      <dt className="text-slate-500">{label}</dt>
      <dd className="font-semibold text-slate-800">{value}</dd>
    </div>
  );
}
