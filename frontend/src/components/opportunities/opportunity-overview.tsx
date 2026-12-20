"use client";

import * as React from "react";
import Link from "next/link";

import { Lock, Plus } from "lucide-react";

import { EmptyState } from "@/components/forms/empty-state";
import { GatedButton } from "@/components/forms/gated-button";
import { SectionEditButton, useSectionEdit, type SectionEdit } from "@/components/forms/section-edit";
import { SortTh, TD } from "@/components/shared/glass-kit";
import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { useConfig } from "@/lib/api/config";
import { useLineItems, useRestoreLine, useRevenue, type Opportunity } from "@/lib/api/opportunities";
import { classificationValueName, isLineLevel, useSalesStructure } from "@/lib/api/sales-structure";
import { formatDayMonYear } from "@/lib/format-date";
import { REPORTING_CURRENCY, formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { ApiError } from "@/lib/api/client";
import { usePageBanner } from "@/stores/page-banner";
import { DropLineDialog } from "./drop-line-dialog";
import { opportunityActionReasons } from "./opportunity-actions";
import { LineCommitDrawer, LinesTable, lineDraftFrom } from "./line-items-editor";
import { OpportunityPageForm, type OpportunitySection } from "./opportunity-page-form";
import { RevenuePlanDrawer } from "./revenue-plan-drawer";
import { FormSection } from "./record-parts";

// Overview tab of the opportunity record: everything captured on the New page, in the New page's order
// (user decision 2026-12-01): account & ownership, opportunity lines, value & forecast, next step, qualification
// (BANT), business classification, contributors, lead information. The stage is in the summary bar above (changed
// through Change stage). No "Record details" card (user decision 2026-12-02): created / modified are in the rail's
// Record card, and the outcome in its Outcome card.
// Read-only field boxes, max two per row. The Edit page shows the same cards with inputs. Cards are numbered and
// collapsible like the New / Edit sections; Contributors and Lead Information start collapsed (user decision 2026-12-02).

// Each card but Lead Information has its own pencil (inline section editing, user decision 2026-12-03); the header has no
// Edit button (user decision 2026-12-03); the Edit page route stays for later. The pencil follows the Edit page's rules: view-only and closed records can't be edited,
// and on an Inactive account only description, qualification remarks and contributors can change (field locks
// inside the card say which).
const SECTIONS: { key: OpportunitySection; title: string }[] = [
  { key: "account", title: "Account & ownership" },
  { key: "lines", title: "Opportunity Lines - What we are selling?" },
  { key: "value", title: "Value & forecast" },
  { key: "next", title: "Next step" },
  { key: "bant", title: "Qualification (BANT)" },
  { key: "classification", title: "Business Classification" },
  { key: "contributors", title: "Contributors" },
];
const INACTIVE_EDITABLE = new Set<OpportunitySection>(["bant", "classification", "contributors"]);

type CardProps = { si: Opportunity; n: number; title: string; edit?: SectionEdit };

export function OpportunityOverview({ si }: { si: Opportunity }) {
  const sections = useSectionEdit<OpportunitySection>();
  const editReason = opportunityActionReasons(si).edit;
  const inactive = si.account_status === "Inactive" ? "The account is Inactive: only description, qualification remarks and contributors can change." : null;
  const cards: Record<OpportunitySection, (p: CardProps) => React.ReactNode> = {
    account: AccountOwnership,
    lines: Lines,
    value: ValueForecast,
    next: NextStep,
    bant: Qualification,
    classification: BusinessClassification,
    contributors: Contributors,
  };
  return (
    <div className="flex flex-col gap-4">
      {SECTIONS.map(({ key, title }, i) => {
        const n = i + 1;
        if (sections.editing === key) return <SectionEditor key={key} si={si} section={key} n={n} title={title} onDone={sections.done} />;
        const Card = cards[key];
        // Opportunity Lines: no card pencil; each line is edited in the card itself (user decision 2026-12-17).
        const edit: SectionEdit | undefined = key === "lines" ? undefined : {
          label: `Edit ${title}`,
          reason: editReason ?? sections.blocked(key) ?? (inactive && !INACTIVE_EDITABLE.has(key) ? inactive : null),
          onEdit: () => sections.start(key),
        };
        return <Card key={key} si={si} n={n} title={title} edit={edit} />;
      })}
      <LeadInformation si={si} n={SECTIONS.length + 1} />
    </div>
  );
}

/** One card in edit mode: the Edit page's form, limited to this card's fields. */
function SectionEditor({ si, section, n, title, onDone }: { si: Opportunity; section: OpportunitySection; n: number; title: string; onDone: () => void }) {
  const config = useConfig();
  const structure = useSalesStructure();
  const lines = useLineItems(si.id);
  if (config.isLoading || structure.isLoading || lines.isLoading) return <LoadingState />;
  const failed = config.isError ? config : structure.isError ? structure : lines.isError ? lines : null;
  if (failed || !config.data || !structure.data || !lines.data) {
    return <QueryErrorState error={failed?.error ?? null} onRetry={() => (failed ?? config).refetch()} />;
  }
  return (
    <OpportunityPageForm
      cfg={config.data}
      structure={structure.data}
      si={si}
      savedLines={lines.data.filter((l) => l.status !== "Dropped")}
      section={{ key: section, n, title, onDone }}
    />
  );
}

export function OverviewCard({
  n,
  title,
  sub,
  aside,
  edit,
  defaultOpen = true,
  children,
}: {
  n?: number;
  title: string;
  sub?: string;
  aside?: React.ReactNode;
  /** The card's pencil (inline section editing). */
  edit?: SectionEdit;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const heading =
    aside && edit ? (
      <span className="flex items-center gap-2">
        {aside}
        <SectionEditButton edit={edit} />
      </span>
    ) : edit ? (
      <SectionEditButton edit={edit} />
    ) : (
      aside
    );
  return (
    <FormSection n={n} idPrefix="ov" title={title} note={sub} aside={heading} collapsible defaultOpen={defaultOpen}>
      <div className="grid grid-cols-1 gap-x-6 gap-y-[18px] sm:grid-cols-2">{children}</div>
    </FormSection>
  );
}

/** A read-only field: label over a soft box (redesign `.in.in-ro`); `full` spans both columns. */
export function ViewField({
  label,
  children,
  full,
  multi,
  empty = "—",
}: {
  label: string;
  children?: React.ReactNode;
  full?: boolean;
  multi?: boolean;
  empty?: React.ReactNode;
}) {
  const blank = children === null || children === undefined || children === "";
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", full && "sm:col-span-2")}>
      <span className="text-sm font-medium text-ink">{label}</span>
      <div
        className={cn(
          "flex min-h-10 gap-2.5 rounded-control border border-line bg-field-disabled-bg px-3 py-[9px] text-sm [overflow-wrap:anywhere]",
          multi ? "min-h-16 items-start leading-normal" : "items-center",
          blank ? "text-ink-muted" : "text-ink",
        )}
      >
        {blank ? empty : children}
      </div>
    </div>
  );
}

const date = (iso: string | null) => (iso ? formatDayMonYear(iso) : null);

/** A table that runs edge to edge inside an OverviewCard. */
const FullWidth = ({ children }: { children: React.ReactNode }) => <div className="-mx-5 sm:col-span-2 sm:-mx-6">{children}</div>;

function AccountOwnership({ si, n, title, edit }: CardProps) {
  return (
    <OverviewCard n={n} title={title} edit={edit}>
      <ViewField label="Account">
        <Link href={`/accounts/${si.account_id}`} className="font-medium text-link hover:underline">
          {si.account_name}
        </Link>
      </ViewField>
      <ViewField label="Sales owner">{si.owner_name}</ViewField>
      <ViewField label="Opportunity name" full>
        {si.name}
      </ViewField>
    </OverviewCard>
  );
}

/** The saved lines (added and edited on the Edit page). A line that did not materialise can be dropped here while the
 *  opportunity is open: it stays visible, struck through, and no longer counts (decision 2026-12-02). */
function SavedLines({ si }: { si: Opportunity }) {
  const lines = useLineItems(si.id);
  const banner = usePageBanner();
  const restore = useRestoreLine();
  const [dropping, setDropping] = React.useState<string | null>(null);
  const revenue = useRevenue(si.id);
  const [allocating, setAllocating] = React.useState<string | null>(null);
  // Lines are edited here, each in its own drawer that saves at once with the revenue it moves; the card has no pencil
  // (user decision 2026-12-17).
  const [editing, setEditing] = React.useState<number | "new" | null>(null);
  const active = (lines.data ?? []).filter((l) => l.status !== "Dropped");
  const activeCount = active.length;
  const dropReason = opportunityActionReasons(si).lineItems;
  const editReason =
    opportunityActionReasons(si).edit ??
    (si.account_status === "Inactive" ? "The account is Inactive: only description, qualification remarks and contributors can change." : null);
  if (lines.isLoading) return <LoadingState />;
  if (lines.isError) return <QueryErrorState error={lines.error} onRetry={() => lines.refetch()} />;
  const drafts = active.map(lineDraftFrom);
  const editingLine = typeof editing === "number" ? active[editing] : undefined;
  return (
    <>
    {lines.data?.length ? (
    <LinesTable
      rows={lines.data.map((l) => ({
        key: l.id, number: l.line_number, type: l.item_type, sbu: l.sbu, sold: l.item_type === "Product" ? l.product : l.offering,
        description: l.description, value: l.line_value, usd: l.line_value_usd, dropped: l.status === "Dropped" ? { reason: l.drop_reason } : null,
        revenue: { system: l.system_total },
      }))}
      currency={si.currency}
      header={{ value: si.estimated_value, usd: si.estimated_value_usd }}
      editReason={editReason}
      onEdit={(id) => setEditing(active.findIndex((l) => l.id === id))}
      dropReason={dropReason}
      onAllocate={setAllocating}
      allocateReason={revenue.data ? opportunityActionReasons(si).delivery : "Revenue is still loading."}
      onDrop={(id) =>
        activeCount <= 1
          ? banner.showError("An opportunity needs at least one active line. To drop everything, close it as Closed Lost.")
          : setDropping(id)
      }
      onRestore={(id) =>
        restore.mutate(
          { id: si.id, lineId: id },
          {
            onSuccess: () => banner.showSuccess("Line restored."),
            onError: (err) => banner.showError(err instanceof ApiError ? err.message : "The line could not be restored."),
          }
        )
      }
    />
    ) : (
      <EmptyState>No lines yet.</EmptyState>
    )}
    <div className="mt-3 px-5 sm:px-6">
      <GatedButton type="button" reason={editReason} onClick={() => setEditing("new")}>
        {editReason ? <Lock className="size-3.5" /> : <Plus className="size-3.5" />} Add Opportunity Line
      </GatedButton>
    </div>
    {editing !== null ? (
      <LineCommitDrawer
        si={si}
        rows={drafts}
        index={editing}
        currency={si.currency}
        rate={si.exchange_rate}
        was={editingLine}
        onClose={() => setEditing(null)}
      />
    ) : null}
    {allocating && revenue.data ? (
      <RevenuePlanDrawer si={si} lines={active} rows={revenue.data.items} fixedLineId={allocating} onClose={() => setAllocating(null)} />
    ) : null}
    <DropLineDialog
      oppId={si.id}
      lineId={dropping}
      lineLabel={`Line ${lines.data?.find((l) => l.id === dropping)?.line_number ?? ""}`}
      onClose={() => setDropping(null)}
    />
    </>
  );
}

function Lines({ si, n, title, edit }: CardProps) {
  return (
    <OverviewCard n={n} title={title} edit={edit}>
      <FullWidth>
        <SavedLines si={si} />
      </FullWidth>
    </OverviewCard>
  );
}

function ValueForecast({ si, n, title, edit }: CardProps) {
  return (
    <OverviewCard n={n} title={title} edit={edit}>
      <ViewField label="Estimated value">
        <span className="tabular-nums">
          {formatMoney(si.estimated_value, si.currency, false)}
          {si.currency !== REPORTING_CURRENCY ? <span className="text-ink-muted">{` · ${formatMoney(si.estimated_value_usd)} USD`}</span> : null}
        </span>
      </ViewField>
      <ViewField label="Expected close date">{date(si.expected_close_date)}</ViewField>
      <ViewField label="Probability">
        <span className="tabular-nums">
          {si.probability}%{si.probability_overridden ? <span className="text-ink-muted"> · overridden</span> : null}
        </span>
      </ViewField>
      <ViewField label="Weighted value">
        <span className="tabular-nums">{formatMoney(si.weighted_value_usd)} USD</span>
      </ViewField>
      {si.probability_overridden ? (
        <ViewField label="Reason for the probability change" full>
          {si.probability_justification}
        </ViewField>
      ) : null}
    </OverviewCard>
  );
}

function NextStep({ si, n, title, edit }: CardProps) {
  return (
    <OverviewCard n={n} title={title} edit={edit}>
      <ViewField label="What happens next?">{si.next_step}</ViewField>
      <ViewField label="Follow-up date">{date(si.next_follow_up_date)}</ViewField>
    </OverviewCard>
  );
}

function Qualification({ si, n, title, edit }: CardProps) {
  const recorded = [si.bant_budget, si.bant_authority, si.bant_need, si.bant_timeline].filter((v) => v?.trim()).length;
  return (
    <OverviewCard
      n={n}
      title={title}
      edit={edit}
      sub="Optional · unknown is fine, fill it in as you learn more"
      aside={
        <span
          className={cn(
            "inline-flex h-[22px] items-center rounded-sm px-2 text-xs font-medium",
            recorded === 4 ? "bg-success-soft text-success" : "bg-brand-wash text-ink-muted",
          )}
        >
          {recorded} of 4 recorded
        </span>
      }
    >
      <ViewField label="Need *" full multi empty="Not recorded">
        {si.bant_need}
      </ViewField>
      <ViewField label="Budget" empty="Not recorded">
        {si.bant_budget}
      </ViewField>
      <ViewField label="Authority" empty="Not recorded">
        {si.bant_authority}
      </ViewField>
      <ViewField label="Timeline" empty="Not recorded">
        {si.bant_timeline}
      </ViewField>
      <ViewField label="Qualification remarks" full multi empty="None">
        {si.qualification_remarks}
      </ViewField>
    </OverviewCard>
  );
}

function BusinessClassification({ si, n, title, edit }: CardProps) {
  const structure = useSalesStructure().data;
  // SBU and what is sold come from the lines (decision 2026-11-27); the rest are header classifications.
  const classes = (structure?.classifications ?? []).filter(
    (c) => !isLineLevel(c) && (c.is_active || si.classifications[c.id])
  );
  return (
    <OverviewCard n={n} title={title} edit={edit}>
      <ViewField label="Geography">{si.geography_name}</ViewField>
      <ViewField label="Region">{si.region_name}</ViewField>
      <ViewField label="Business category">{si.business_category}</ViewField>
      {classes.map((c) => (
        <ViewField key={c.id} label={c.name}>
          {si.classifications[c.id] ? classificationValueName(structure, si.classifications[c.id]) : null}
        </ViewField>
      ))}
      <ViewField label="Description / remarks" full multi>
        {si.description}
      </ViewField>
    </OverviewCard>
  );
}

function Contributors({ si, n, title, edit }: CardProps) {
  return (
    <OverviewCard n={n} defaultOpen={false} title={title} edit={edit} sub="Presales, delivery and others who work on the deal; no booking credit.">
      <FullWidth>
        {si.contributors.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[480px] table-fixed border-collapse text-sm">
              <colgroup>
                <col className="w-[6%]" />
                <col className="w-[52%]" />
                <col className="w-[42%]" />
              </colgroup>
              <thead>
                <tr>
                  <SortTh label="#" />
                  <SortTh label="Contributor" />
                  <SortTh label="Role" />
                </tr>
              </thead>
              <tbody>
                {si.contributors.map((c, i) => (
                  <tr key={`${c.user_id}-${c.role_id}`} className="border-b border-line-soft last:border-b-0">
                    <td className={cn(TD, "text-ink-muted tabular-nums")}>{i + 1}</td>
                    <td className={cn(TD, "truncate font-medium text-ink")} title={c.user_name}>{c.user_name || "—"}</td>
                    <td className={cn(TD, "truncate text-ink-body")} title={c.role}>{c.role || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState>No contributors.</EmptyState>
        )}
      </FullWidth>
    </OverviewCard>
  );
}

function LeadInformation({ si, n }: { si: Opportunity; n: number }) {
  return (
    <OverviewCard n={n} defaultOpen={false} title="Lead Information">
      <ViewField label="Lead type">{si.lead_type}</ViewField>
      <ViewField label="Lead source">{si.lead_source}</ViewField>
    </OverviewCard>
  );
}
