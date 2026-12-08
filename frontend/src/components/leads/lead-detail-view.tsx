"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRightLeft, BadgeCheck, XCircle } from "lucide-react";

import { ExportButton } from "@/components/forms/export-button";
import { ActivityTimelineCards } from "@/components/activities/activity-timeline-cards";
import { AttachmentsPanel } from "@/components/attachments/attachments-panel";
import { GatedButton } from "@/components/forms/gated-button";
import { useSectionEdit, type SectionEdit } from "@/components/forms/section-edit";
import { StatusBadge } from "@/components/forms/status-badge";
import { OverviewCard, ViewField } from "@/components/opportunities/opportunity-overview";
import { RecordBackBar } from "@/components/opportunities/record-parts";
import { SalesContactsEditor } from "@/components/sales/contacts-editor";
import { TD } from "@/components/shared/glass-kit";
import { HistoryPanel } from "@/components/shared/history-panel";
import { OwnershipHistory } from "@/components/shared/ownership-history";
import { LoadingState, ScreenState, StageBadge, Tabs } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { MainStatusBadge } from "@/components/shared/stage-badges";
import { PageBanner } from "@/components/shell/page-banner";
import { TaskList } from "@/components/tasks/task-list";
import { lookupLabel, useConfig } from "@/lib/api/config";
import {
  LEAD_STATUS_LABELS,
  useLead,
  useLeadContacts,
  useLeadHistory,
  useSaveLeadContacts,
  type Lead,
} from "@/lib/api/leads";
import { useSalesStructure } from "@/lib/api/sales-structure";
import { formatDayMonYear } from "@/lib/format-date";
import { REPORTING_CURRENCY, formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { LeadDialog, type LeadAction } from "./lead-dialogs";
import { LeadForm, type LeadSection } from "./lead-form-view";

// Lead record (decision 2026-11-27; designed by dev from the opportunity record's layout and kit, logged in
// docs/UI_REDESIGN.md): back bar, title with status and actions (Edit, Change stage, Convert, Disqualify), a facts
// card, then tabs. Converted / disqualified leads are read-only; a converted lead links to its opportunity.

type Tab = "overview" | "contacts" | "activities" | "tasks" | "history" | "files" | "audit";
const TABS: Tab[] = ["overview", "contacts", "activities", "tasks", "history", "files", "audit"];
const VIEW_ONLY = "You can view this lead but not change it.";

/** Why each action is unavailable (null = available); mirrors the API (services/leads.lock_reason, can_edit). */
function leadReasons(x: Lead) {
  const lock = !x.can_edit
    ? VIEW_ONLY
    : x.status === "converted"
      ? "Converted leads are read-only: work on the opportunity."
      : x.status === "disqualified"
        ? `Disqualified (${x.disposition}) leads are read-only.`
        : x.account_status === "Inactive"
          ? "The account is Inactive: reactivate it first."
          : null;
  return {
    edit: lock,
    changeStage: lock,
    convert: lock ?? (x.account_status !== "Approved" ? "Only leads on Approved accounts can be converted." : null),
    disqualify: lock,
    activity: x.account_status === "Approved" ? null : "Activities can be logged only on Approved accounts.",
  };
}

export function LeadDetailView({ id, initialTab }: { id: string; initialTab?: string }) {
  const query = useLead(id);
  if (query.isLoading) return <ScreenState><LoadingState /></ScreenState>;
  if (query.isError || !query.data) return <ScreenState><QueryErrorState error={query.error} onRetry={() => query.refetch()} /></ScreenState>;
  return <Detail lead={query.data} initialTab={TABS.find((t) => t === initialTab)} />;
}

function Detail({ lead, initialTab }: { lead: Lead; initialTab?: Tab }) {
  const [tab, setTab] = React.useState<Tab>(initialTab ?? "overview");
  const [action, setAction] = React.useState<LeadAction | null>(null);
  const reasons = leadReasons(lead);
  const contacts = useLeadContacts(lead.id);
  const saveContacts = useSaveLeadContacts();
  const open = lead.status === "open";

  return (
    <main className="min-w-0 flex-1 px-4 pb-10 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-[1400px]">
        <RecordBackBar code={lead.code} href="/leads" label="Leads" />
        <header className="mt-1 mb-5 flex flex-col gap-4 lg:flex-row lg:items-start lg:gap-6">
          <div className="min-w-0 flex-1">
            <h1 className="mb-2 flex flex-wrap items-center gap-2.5 text-4xl leading-[1.15] font-normal tracking-[-.03em] text-ink">
              {lead.name}
              <span className="flex translate-y-[3px] flex-wrap gap-2 tracking-normal">
                {open ? <MainStatusBadge status="Lead" className="h-[22px] px-2 text-xs tracking-normal" /> : <StatusBadge value={LEAD_STATUS_LABELS[lead.status]} />}
                {lead.disposition ? <StatusBadge value={lead.disposition} /> : null}
              </span>
            </h1>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm text-ink-muted">
              <Link href={`/accounts/${lead.account_id}`} className="font-medium text-link hover:underline">
                {lead.account_name}
              </Link>
              <span>
                {lead.owner_name}
                {lead.manager_name ? ` · ${lead.manager_name}` : ""}
              </span>
              {lead.legacy_code ? <span title="Code before Leads and Opportunities were split">Was {lead.legacy_code}</span> : null}
            </div>
            <PageBanner />
          </div>
          <div className="flex flex-none flex-wrap gap-2 pt-1">
            {open ? (
              <>
                <GatedButton reason={reasons.changeStage} variant="outline" onClick={() => setAction("transition")}>
                  <ArrowRightLeft className="size-4" /> Change stage
                </GatedButton>
                <GatedButton reason={reasons.disqualify} variant="outline" onClick={() => setAction("disqualify")}>
                  <XCircle className="size-4" /> Disqualify
                </GatedButton>
                <GatedButton reason={reasons.convert} onClick={() => setAction("convert")}>
                  <BadgeCheck className="size-4" /> Convert to opportunity
                </GatedButton>
              </>
            ) : null}
          </div>
        </header>

        <Outcome lead={lead} />
        <Facts lead={lead} />

        <div className="mt-4 flex min-w-0 flex-col gap-4">
          <Tabs<Tab>
            variant="pill"
            tabs={[
              { id: "overview", label: "Overview" },
              { id: "contacts", label: "Contacts" },
              { id: "files", label: "Attachments" },
              { id: "audit", label: "Change log" },
              // No More menu, as on the opportunity record; Stage history renamed Timeline (user decision 2026-12-03).
              { id: "activities", label: "Activities" },
              { id: "tasks", label: "Tasks" },
              { id: "history", label: "Timeline" },
            ]}
            active={tab}
            onChange={setTab}
          />
          {/* Kept mounted while another tab shows, so a card being edited keeps its input (inline section editing,
              user decision 2026-12-03). */}
          <div hidden={tab !== "overview"}>
            <Overview lead={lead} editReason={reasons.edit} />
          </div>
          {tab === "contacts" ? (
            <section aria-label="Contacts" className="rounded-card border border-glass-line bg-glass-card p-5 shadow-card backdrop-blur-[var(--blur-card)] sm:p-6">
              <SalesContactsEditor owner={lead} editable={!reasons.edit} current={contacts} save={saveContacts} />
            </section>
          ) : null}
          {tab === "activities" ? (
            <ActivityTimelineCards
              filter={{ lead_id: lead.id }}
              preset={{ context_type: "lead", lead_id: lead.id, record_label: `${lead.code} · ${lead.name}` }}
              logReason={reasons.activity}
              description="Calls, emails, meetings and notes while qualifying this lead"
            />
          ) : null}
          {tab === "tasks" ? <TaskList filter={{ lead_id: lead.id }} preset={{ lead_id: lead.id, record_label: `${lead.code} · ${lead.name}`, account_id: lead.account_id, account_name: lead.account_name }} /> : null}
          {tab === "history" ? (
            <div className="flex flex-col gap-5">
              <OwnershipHistory entityType="lead" entityId={lead.id} />
              <StageHistory id={lead.id} />
            </div>
          ) : null}
          {tab === "files" ? <AttachmentsPanel variant="full" entityType="lead" entityId={lead.id} description="Briefs, RFIs and qualification notes" /> : null}
          {tab === "audit" ? <HistoryPanel entityType="lead" entityId={lead.id} /> : null}
        </div>
      </div>
      <LeadDialog lead={lead} action={action} onClose={() => setAction(null)} />
    </main>
  );
}

function Outcome({ lead }: { lead: Lead }) {
  if (lead.status === "converted") {
    return (
      <p className="mb-4 rounded-card border border-line bg-tint px-4 py-3 text-sm text-ink-body">
        Converted on {lead.converted_at ? formatDayMonYear(lead.converted_at) : "—"} to{" "}
        <Link href={`/opportunities/${lead.converted_opportunity_id}`} className="font-semibold text-link hover:underline">
          {lead.converted_opportunity_code}
        </Link>
        . This lead is read-only; continue on the opportunity.
      </p>
    );
  }
  if (lead.status === "disqualified") {
    return (
      <p className="mb-4 rounded-card border border-warning-border bg-warning-wash px-4 py-3 text-sm text-warning">
        Disqualified ({lead.disposition}) on {lead.disposition_date ? formatDayMonYear(lead.disposition_date) : "—"}
        {lead.disposition_remarks ? `: ${lead.disposition_remarks}` : ""}. Read-only.
      </p>
    );
  }
  if (lead.account_status === "Inactive") {
    return <p className="mb-4 rounded-card border border-warning-border bg-warning-wash px-4 py-3 text-sm text-warning">The account is Inactive: this lead cannot progress until it is reactivated.</p>;
  }
  return null;
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-[1_1_0] flex-col">
      <small className="text-xs text-ink-muted">{label}</small>
      <b className="mt-auto pt-1 text-lg font-semibold text-ink tabular-nums">{children}</b>
    </div>
  );
}

function Facts({ lead }: { lead: Lead }) {
  const foreign = lead.currency !== REPORTING_CURRENCY;
  const today = new Date().toISOString().slice(0, 10);
  const late = lead.status === "open" && !!lead.next_follow_up_date && lead.next_follow_up_date < today;
  return (
    <section aria-label="Summary" className="flex flex-wrap items-stretch gap-x-6 gap-y-3 rounded-card border border-glass-line bg-glass-card px-6 py-5 shadow-card backdrop-blur-[var(--blur-card)]">
      <div className="flex min-w-[180px] flex-[1.6_1_0] flex-col">
        <small className="text-xs text-ink-muted">Indicative value · never in the pipeline</small>
        <b className="mt-auto pt-1 text-3xl leading-[1.1] font-normal tracking-[-.02em] whitespace-nowrap text-ink tabular-nums">
          {lead.indicative_value ? formatMoney(lead.indicative_value, lead.currency) : "—"}
          {foreign && lead.indicative_value ? <em className="ml-1.5 text-sm tracking-normal text-ink-muted not-italic">{formatMoney(lead.indicative_value_usd)}</em> : null}
        </b>
      </div>
      <Fact label="Stage">
        <StageBadge name={lead.sub_stage_name} color={lead.stage_color} />
      </Fact>
      <Fact label="In this stage">{lead.status === "open" ? `${lead.days_in_stage} days` : "—"}</Fact>
      <Fact label="Next step">
        <span className={cn("block truncate text-sm font-medium", lead.next_step ? "text-ink" : "text-danger")} title={lead.next_step ?? undefined}>
          {lead.status !== "open" ? "—" : lead.next_step || "No next step"}
        </span>
        {lead.next_follow_up_date && lead.status === "open" ? (
          <small className={cn("block text-xs font-normal", late ? "text-danger" : "text-ink-muted")}>{formatDayMonYear(lead.next_follow_up_date)}</small>
        ) : null}
      </Fact>
    </section>
  );
}

// Each card has its own pencil (inline section editing, user decision 2026-12-03); the header has no Edit button (user decision 2026-12-03); the Edit page route stays for later.
// Converted, disqualified and view-only leads, and leads on an Inactive account, can't be edited (the header's
// Edit reason). The lead and Next step cards show what the facts strip summarises, so every field can be edited here.
const LEAD_SECTIONS: { key: LeadSection; title: string }[] = [
  { key: "lead", title: "The lead" },
  { key: "next", title: "Next step" },
  { key: "bant", title: "Qualification (BANT)" },
  { key: "classification", title: "Lead details" },
];

function Overview({ lead, editReason }: { lead: Lead; editReason: string | null }) {
  const sections = useSectionEdit<LeadSection>();
  const config = useConfig();
  const structure = useSalesStructure();
  const cfg = config.data;
  const classes = (structure.data?.classifications ?? []).filter((c) => lead.classifications[c.id]);
  const valueName = (clsId: string) => structure.data?.classifications.find((c) => c.id === clsId)?.values.find((v) => v.id === lead.classifications[clsId])?.name ?? "—";
  const edit = (key: LeadSection, title: string): SectionEdit => ({
    label: `Edit ${title}`,
    reason: editReason ?? sections.blocked(key),
    onEdit: () => sections.start(key),
  });
  const cards: Record<LeadSection, (title: string) => React.ReactNode> = {
    lead: (title) => (
      <OverviewCard title={title} edit={edit("lead", title)}>
        <ViewField label="Lead name" full>
          {lead.name}
        </ViewField>
        <ViewField label="Account">
          <Link href={`/accounts/${lead.account_id}`} className="font-medium text-link hover:underline">
            {lead.account_name}
          </Link>
        </ViewField>
        <ViewField label="Owner">{lead.owner_name}</ViewField>
        <ViewField label="Stage">{lead.sub_stage_name}</ViewField>
        <ViewField label="Indicative value">
          {lead.provisional_value ? <span className="tabular-nums">{formatMoney(lead.provisional_value, lead.currency)}</span> : null}
        </ViewField>
      </OverviewCard>
    ),
    next: (title) => (
      <OverviewCard title={title} edit={edit("next", title)}>
        <ViewField label="Next step">{lead.next_step}</ViewField>
        <ViewField label="Follow-up date">{lead.next_follow_up_date ? formatDayMonYear(lead.next_follow_up_date) : null}</ViewField>
      </OverviewCard>
    ),
    bant: (title) => (
      <OverviewCard title={title} sub="Need is required to convert the lead into an opportunity" edit={edit("bant", title)}>
        <ViewField label="Budget">{lead.bant_budget}</ViewField>
        <ViewField label="Authority">{lead.bant_authority}</ViewField>
        <ViewField label="Need" full multi empty="Not recorded">
          {lead.bant_need}
        </ViewField>
        <ViewField label="Timeline">{lead.bant_timeline}</ViewField>
        <ViewField label="Qualification remarks" full multi>
          {lead.qualification_remarks}
        </ViewField>
      </OverviewCard>
    ),
    classification: (title) => (
      <OverviewCard title={title} edit={edit("classification", title)}>
        <ViewField label="Lead type">{lead.lead_type}</ViewField>
        <ViewField label="Lead source">{lead.lead_source}</ViewField>
        <ViewField label="Business category">{lead.business_category || lookupLabel(cfg, lead.business_category_id)}</ViewField>
        <ViewField label="Geography / region">{[lead.geography_name, lead.region_name].filter(Boolean).join(" › ")}</ViewField>
        {classes.map((c) => (
          <ViewField key={c.id} label={c.name}>
            {valueName(c.id)}
          </ViewField>
        ))}
        <ViewField label="Description" full multi>
          {lead.description}
        </ViewField>
      </OverviewCard>
    ),
  };
  return (
    <div className="flex flex-col gap-4">
      {LEAD_SECTIONS.map(({ key, title }) => {
        if (sections.editing !== key) return <React.Fragment key={key}>{cards[key](title)}</React.Fragment>;
        if (config.isLoading || structure.isLoading) return <LoadingState key={key} />;
        if (!config.data || !structure.data) {
          const failed = config.isError ? config : structure;
          return <QueryErrorState key={key} error={failed.error} onRetry={() => failed.refetch()} />;
        }
        return (
          <LeadForm
            key={key}
            cfg={config.data}
            structure={structure.data}
            lead={lead}
            preset={{}}
            section={{ key, title, onDone: sections.done }}
          />
        );
      })}
    </div>
  );
}

function StageHistory({ id }: { id: string }) {
  const history = useLeadHistory(id);
  if (history.isLoading) return <LoadingState />;
  if (history.isError) return <QueryErrorState error={history.error} onRetry={() => history.refetch()} />;
  const rows = history.data ?? [];
  return (
    <section aria-label="Timeline" className="overflow-hidden rounded-card border border-glass-line bg-glass-card shadow-card backdrop-blur-[var(--blur-card)]">
      <div className="flex justify-end px-4 py-2">
        <ExportButton
          size="sm"
          title="Lead stage history"
          columns={[
            { header: "Stage", value: (h: (typeof rows)[number]) => h.to_sub_stage },
            { header: "Entered", value: (h) => h.effective_date },
            { header: "Days in stage", value: (h) => h.days_in_stage },
            { header: "Moved back", value: (h) => (h.is_backward ? "Yes" : "No") },
            { header: "Changed by", value: (h) => h.changed_by_name },
            { header: "Remarks", value: (h) => h.remarks },
          ]}
          rows={() => rows}
          disabled={!rows.length}
        />
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] table-fixed border-collapse text-sm">
          <thead className="border-b border-line text-left text-xs text-ink-muted">
            <tr>
              <th className="w-[6%] px-4 py-2.5 font-medium">#</th>
              <th className="w-[28%] px-3 py-2.5 font-medium">Stage</th>
              <th className="w-[16%] px-3 py-2.5 font-medium">Entered</th>
              <th className="w-[14%] px-3 py-2.5 text-right font-medium">Days in stage</th>
              <th className="w-[16%] px-3 py-2.5 font-medium">Changed by</th>
              <th className="w-[20%] px-3 py-2.5 font-medium">Remarks</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((h, i) => (
              <tr key={h.id} className="border-b border-line-soft last:border-b-0">
                <td className={cn(TD, "text-ink-muted tabular-nums")}>{i + 1}</td>
                <td className={TD}>
                  <span className="font-medium text-ink">{h.to_sub_stage}</span>
                  {h.is_backward ? <span className="ml-1.5 text-xs text-warning">Moved back</span> : null}
                </td>
                <td className={cn(TD, "tabular-nums")}>{formatDayMonYear(h.effective_date)}</td>
                <td className={cn(TD, "text-right tabular-nums")}>
                  {h.days_in_stage === null ? "—" : `${h.days_in_stage}${h.is_current ? " so far" : ""}`}
                </td>
                <td className={cn(TD, "truncate")}>{h.changed_by_name || "—"}</td>
                <td className={cn(TD, "truncate")} title={h.remarks ?? undefined}>
                  {h.remarks || "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
