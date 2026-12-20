"use client";

import * as React from "react";
import { Ban, Lock, Pencil, Plus, RotateCcw, Split, Trash2 } from "lucide-react";

import { ChoiceChips } from "@/components/forms/choice-chips";
import { ClassificationValueCombo } from "@/components/forms/classification-value-combo";
import { ConfirmationDialog } from "@/components/forms/confirmation-dialog";
import { FormDrawer } from "@/components/forms/form-drawer";
import { EmptyState } from "@/components/forms/empty-state";
import { ButtonSpinner, Field } from "@/components/forms/form-primitives";
import { GatedButton } from "@/components/forms/gated-button";
import { SortTh, TD } from "@/components/shared/glass-kit";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { ApiError } from "@/lib/api/client";
import { LINE_ITEM_TYPE_LABEL, useUpdateOpportunity, type LineItem, type LineItemInput, type LineItemType, type Opportunity } from "@/lib/api/opportunities";
import { byCode, extraLineClassifications, selectableValues, useSalesStructure, type SalesStructure } from "@/lib/api/sales-structure";
import { REPORTING_CURRENCY, atRate, formatMoney, formatRate } from "@/lib/money";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";

import { FormSection } from "./record-parts";
import { ChangeReasonDialog } from "./change-reason-dialog";
import { LiveImpactSection, useLiveImpact } from "./revenue-impact";

// What an opportunity sells (decisions 2026-11-27 and 2026-11-29, docs/REQUIREMENTS.md "Opportunity line items"):
// each line is a Product or a Service, with its SBU, the Product / Service Offering, a description and a value; the
// estimated value is the sum of the lines. Lines are a table with Add and Edit: on the New page a popup, saved with the
// form; on a saved record (Edit page, Overview card) a right drawer that saves the line at once, with the revenue it
// moves shown below it and saved with it (user decision 2026-12-17: no popup, no second Save on the page); the record's Overview shows them read-only (no Line items tab, decision 2026-12-01). Quantity, unit price, revenue stream, ARR and remarks are no longer entered (Salesforce values are
// kept as they are); revenue is projected on the Revenue tab, delivery detail on the Sale Items tab.
// Designed by dev (docs/UI_REDESIGN.md register) until UX delivers a line-items design.

// --- Line drafts (shared by the record's editor and the New opportunity form) ----------------------------------

export type LineDraft = {
  id?: string;
  sbu_value_id: string;
  item_type: LineItemType;
  offering_value_id: string;
  product_value_id: string;
  description: string;
  line_value: string;
  // null = calculated from the value at the record's rate; a string = what is held or was typed over it.
  line_value_usd: string | null;
  // Not edited any more; sent back unchanged so imported values survive an edit.
  revenue_stream_id: string;
  arr: string;
  remarks: string;
  // Picks for the other line-level classifications: {classification id: value id}.
  classes: Record<string, string>;
};

const str = (v: number | string | null | undefined) => (v === null || v === undefined ? "" : String(v));
const num = (v: string) => (v.trim() === "" ? null : Number(v));

export const blankLine = (sbu = ""): LineDraft => ({
  sbu_value_id: sbu, item_type: "Services", offering_value_id: "", product_value_id: "", description: "", line_value: "",
  line_value_usd: null,
  revenue_stream_id: "", arr: "", remarks: "", classes: {},
});

export const lineDraftFrom = (l: LineItem): LineDraft => ({
  id: l.id, sbu_value_id: l.sbu_value_id, item_type: l.item_type, offering_value_id: l.offering_value_id ?? "",
  product_value_id: l.product_value_id ?? "", description: l.description, line_value: str(l.line_value),
  line_value_usd: str(l.line_value_usd),
  revenue_stream_id: l.revenue_stream_id ?? "", arr: str(l.arr), remarks: l.remarks ?? "",
  classes: Object.fromEntries(Object.entries(l.classifications ?? {}).filter((e): e is [string, string] => !!e[1])),
});

/** A line of an assistant draft, which may still miss parts. */
export const lineDraftFromInput = (l: Partial<LineItemInput>): LineDraft => ({
  ...blankLine(l.sbu_value_id ?? ""),
  item_type: l.item_type ?? "Services",
  offering_value_id: l.offering_value_id ?? "",
  product_value_id: l.product_value_id ?? "",
  description: l.description ?? "",
  line_value: str(l.line_value),
  classes: Object.fromEntries(Object.entries(l.classifications ?? {}).filter((e): e is [string, string] => !!e[1])),
});

export const lineDraftValue = (r: LineDraft) => Number(r.line_value || 0);

export const lineDraftUsd = (r: LineDraft, rate: number) =>
  r.line_value_usd?.trim() ? Number(r.line_value_usd) : atRate(lineDraftValue(r), rate);

type LineErrorKey = "sbu" | "sold" | "description" | "value" | "usd";

/** What is missing on a line, per field (the API checks the same). */
export function lineDraftErrors(r: LineDraft): Partial<Record<LineErrorKey, string>> {
  const e: Partial<Record<LineErrorKey, string>> = {};
  if (!r.sbu_value_id) e.sbu = "Select the SBU.";
  if (r.item_type === "Services" && !r.offering_value_id) e.sold = "Select the Service Offering.";
  if (r.item_type === "Product" && !r.product_value_id) e.sold = "Select the Product.";
  if (!r.description.trim()) e.description = "Describe the line.";
  if (r.line_value.trim() === "" || Number(r.line_value) < 0) e.value = "Enter the line value (0 or more).";
  if (r.line_value_usd?.trim() && Number(r.line_value_usd) < 0) e.usd = "The USD value can't be negative.";
  return e;
}

/** The first thing missing on a line, or null. */
export function lineDraftProblem(r: LineDraft): string | null {
  return Object.values(lineDraftErrors(r))[0] ?? null;
}

export const toLineInput = (r: LineDraft): LineItemInput => ({
  ...(r.id ? { id: r.id } : {}),
  sbu_value_id: r.sbu_value_id,
  item_type: r.item_type,
  offering_value_id: r.item_type === "Services" ? r.offering_value_id || null : null,
  product_value_id: r.item_type === "Product" ? r.product_value_id || null : null,
  description: r.description.trim(),
  quantity: null,
  unit_price: null,
  line_value: num(r.line_value) ?? 0,
  ...(r.line_value_usd?.trim() ? { line_value_usd: Number(r.line_value_usd) } : {}),
  revenue_stream_id: r.revenue_stream_id || null,
  arr: num(r.arr),
  remarks: r.remarks.trim() || null,
  classifications: Object.fromEntries(Object.entries(r.classes).map(([k, v]) => [k, v || null])),
});

/** The name of what a draft line sells (for the suggested opportunity name and the New page table). */
export function soldName(structure: SalesStructure | undefined, r: LineDraft | undefined): string {
  if (!r) return "";
  const code = r.item_type === "Services" ? "OFFERING" : "PRODUCT";
  const id = r.item_type === "Services" ? r.offering_value_id : r.product_value_id;
  return byCode(structure, code)?.values.find((v) => v.id === id)?.name ?? "";
}

const TYPE_OPTIONS: { value: LineItemType; label: string }[] = [
  { value: "Product", label: LINE_ITEM_TYPE_LABEL.Product },
  { value: "Services", label: LINE_ITEM_TYPE_LABEL.Services },
];

/** One line's fields, two per row, with inline errors (the add / edit popup). `was` is the saved line, so its
 *  inactive values stay selectable. */
function LineFields({
  r,
  onPatch,
  was,
  id,
  currency,
  rate,
  errors = {},
}: {
  r: LineDraft;
  onPatch: (patch: Partial<LineDraft>) => void;
  was?: LineItem;
  id: string;
  currency: string;
  rate: number;
  errors?: Partial<Record<LineErrorKey, string>>;
}) {
  const structure = useSalesStructure().data;
  const sbus = byCode(structure, "SBU")?.values ?? [];
  const extras = extraLineClassifications(structure);
  const services = r.item_type === "Services";
  const bad = (k: LineErrorKey) => (errors[k] ? true : undefined);
  return (
    <div className="grid grid-cols-1 gap-x-4 gap-y-4 sm:grid-cols-2">
      <Field label="Type" required>
        <ChoiceChips ariaLabel="Line type" options={TYPE_OPTIONS} value={r.item_type} onChange={(t) => t && onPatch({ item_type: t })} />
      </Field>
      <Field label="SBU" htmlFor={`${id}-sbu`} required error={errors.sbu}>
        <NativeSelect id={`${id}-sbu`} aria-invalid={bad("sbu")} value={r.sbu_value_id} onChange={(e) => onPatch({ sbu_value_id: e.target.value })}>
          <option value="">Select…</option>
          {sbus.filter((v) => v.is_active || v.id === was?.sbu_value_id).map((v) => (
            <option key={v.id} value={v.id}>{v.name}</option>
          ))}
        </NativeSelect>
      </Field>
      <Field label={services ? "Service Offering" : "Product"} htmlFor={`${id}-${services ? "offering" : "product"}`} required error={errors.sold} className="sm:col-span-2">
        {services ? (
          <ClassificationValueCombo id={`${id}-offering`} code="OFFERING" placeholder="Search…" value={r.offering_value_id || null} current={was?.offering_value_id} onChange={(v) => onPatch({ offering_value_id: v ?? "" })} />
        ) : (
          <ClassificationValueCombo id={`${id}-product`} code="PRODUCT" placeholder="Search…" value={r.product_value_id || null} current={was?.product_value_id} onChange={(v) => onPatch({ product_value_id: v ?? "" })} />
        )}
      </Field>
      {extras.map((c) => (
        <Field key={c.id} label={c.name} htmlFor={`${id}-cls-${c.id}`} required={c.is_mandatory}>
          <NativeSelect
            id={`${id}-cls-${c.id}`}
            value={r.classes[c.id] ?? ""}
            onChange={(e) => onPatch({ classes: { ...r.classes, [c.id]: e.target.value } })}
          >
            <option value="">{c.is_mandatory ? "Select…" : "None"}</option>
            {selectableValues(c, r.classes, was?.classifications?.[c.id] ?? undefined).map((v) => (
              <option key={v.id} value={v.id}>{v.name}</option>
            ))}
          </NativeSelect>
        </Field>
      ))}
      <Field label="Description" htmlFor={`${id}-description`} required error={errors.description}>
        <Input id={`${id}-description`} aria-invalid={bad("description")} className="h-10" value={r.description} onChange={(e) => onPatch({ description: e.target.value })} />
      </Field>
      <Field label={`Value (${currency})`} htmlFor={`${id}-value`} required error={errors.value}>
        <Input
          id={`${id}-value`}
          aria-invalid={bad("value")}
          className="h-10"
          type="number"
          min={0}
          value={r.line_value}
          // A new value is recalculated in USD; back at the saved value, the saved USD figure returns.
          onChange={(e) => onPatch({ line_value: e.target.value, line_value_usd: was && Number(e.target.value) === was.line_value ? String(was.line_value_usd) : null })}
        />
      </Field>
      {currency !== REPORTING_CURRENCY ? (
        <Field label={`Value (${REPORTING_CURRENCY})`} htmlFor={`${id}-usd`} error={errors.usd} hint={`Calculated at ${formatRate(currency, rate)}; you can change it.`}>
          <Input
            id={`${id}-usd`}
            aria-invalid={bad("usd")}
            className="h-10"
            type="number"
            min={0}
            value={r.line_value_usd ?? (r.line_value.trim() ? String(atRate(lineDraftValue(r), rate)) : "")}
            onChange={(e) => onPatch({ line_value_usd: e.target.value })}
            onBlur={() => r.line_value_usd?.trim() === "" && onPatch({ line_value_usd: null })}
          />
        </Field>
      ) : null}
    </div>
  );
}

/** The add / edit popup for one line draft. `onSave` gets the finished draft; `onRemove` (edit only) removes it. */
function LineDialog({
  initial,
  title,
  currency,
  rate,
  was,
  pending = false,
  saveLabel,
  onSave,
  onRemove,
  removeReason,
  onClose,
}: {
  initial: LineDraft;
  title: string;
  currency: string;
  rate: number;
  was?: LineItem;
  pending?: boolean;
  saveLabel: string;
  onSave: (d: LineDraft) => void;
  onRemove?: () => void;
  removeReason?: string | null;
  onClose: () => void;
}) {
  const banner = usePageBanner();
  const [draft, setDraft] = React.useState<LineDraft>(initial);
  const [invalid, setInvalid] = React.useState(false);
  const [confirmRemove, setConfirmRemove] = React.useState(false);
  const errors = invalid ? lineDraftErrors(draft) : {};
  const submit = () => {
    const bad = lineDraftProblem(draft);
    if (bad) {
      setInvalid(true);
      banner.showWarning(bad);
      // Scroll the popup to the first marked field (CLAUDE.md: Save marks each missing field and scrolls to the first).
      requestAnimationFrame(() => document.querySelector("[data-slot=dialog-content] [aria-invalid=true]")?.scrollIntoView({ block: "center" }));
      return;
    }
    onSave(draft);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>What is being sold; the estimated value is the sum of the lines.</DialogDescription>
        </DialogHeader>
        <LineFields r={draft} onPatch={(p) => setDraft((d) => ({ ...d, ...p }))} was={was} id="li-dialog" currency={currency} rate={rate} errors={errors} />
        <DialogFooter>
          {onRemove ? (
            <Button type="button" variant="ghost" className="mr-auto text-danger" disabled={!!removeReason || pending} title={removeReason ?? undefined} onClick={() => setConfirmRemove(true)}>
              <Trash2 className="size-4" /> Remove line
            </Button>
          ) : null}
          <Button type="button" variant="outline" onClick={onClose} disabled={pending}>Cancel</Button>
          <Button type="button" onClick={submit} disabled={pending}>{pending ? <ButtonSpinner /> : null}{saveLabel}</Button>
        </DialogFooter>
        {onRemove ? (
          <ConfirmationDialog
            open={confirmRemove}
            onOpenChange={setConfirmRemove}
            title="Remove this line?"
            message="The line is removed and the estimated value recalculated. Its revenue rows and sale items stay on the opportunity (as All)."
            confirmLabel="Remove line"
            onConfirm={() => {
              setConfirmRemove(false);
              onRemove();
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/** The lines table (New page and record): #, type, SBU, what is sold, description, value, actions; total = estimated
 *  value. With `revenue` on the rows (a saved record) the Revenue allocation column replaces Description: "Allocated"
 *  when people scheduled the whole line, else "Pending" (the system's placeholder revenue is not an allocation), with
 *  the row highlighted and an Allocate link to the Split revenue drawer (user decision 2026-12-18).
 *  Actions: Edit (`onEdit`) and Drop / Restore (`onDrop`), either or both; none = read-only. */
export function LinesTable({
  rows,
  currency,
  header,
  invalidRows,
  editReason,
  onEdit,
  onDrop,
  onRestore,
  dropReason,
  onAllocate,
  allocateReason,
}: {
  /** `dropped` lines stay visible (struck through, with why) but are not in the total. */
  rows: {
    key: string; number: number; type: LineItemType; sbu: string; sold: string; description: string; value: number; usd: number;
    dropped?: { reason: string } | null;
    /** The line's hidden system revenue (0 = all scheduled by hand). */
    revenue?: { system: number };
  }[];
  currency: string;
  /** The record's saved totals: a migrated opportunity's may differ from the sum of its lines. */
  header?: { value: number; usd: number };
  invalidRows?: Set<string>;
  editReason?: string | null;
  onEdit?: (key: string) => void;
  /** Overview: drop a line that did not materialise / bring it back. Disabled with `dropReason` when not allowed. */
  onDrop?: (key: string) => void;
  onRestore?: (key: string) => void;
  dropReason?: string | null;
  /** Revenue allocation: opens the Split revenue drawer for the line. Disabled with `allocateReason`. */
  onAllocate?: (key: string) => void;
  allocateReason?: string | null;
}) {
  const total = rows.reduce((a, r) => a + (r.dropped ? 0 : r.value), 0);
  const totalUsd = rows.reduce((a, r) => a + (r.dropped ? 0 : r.usd), 0);
  const foreign = currency !== REPORTING_CURRENCY;
  const differs = !!header && (Math.abs(header.value - total) > 0.5 || (foreign && Math.abs(header.usd - totalUsd) > 0.5));
  const editable = !!onEdit || !!onDrop;
  const both = !!onEdit && !!onDrop;
  const withRevenue = rows.some((r) => r.revenue);
  const unscheduled = (r: (typeof rows)[number]) => !r.dropped && !!r.revenue && Math.abs(r.revenue.system) >= 0.005;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[760px] table-fixed border-collapse text-sm">
        <colgroup>
          <col className="w-[5%]" />
          <col className="w-[11%]" />
          <col className="w-[12%]" />
          <col className={foreign ? "w-[20%]" : "w-[24%]"} />
          <col className={foreign ? (editable ? "w-[19%]" : "w-[22%]") : editable ? "w-[27%]" : "w-[30%]"} />
          <col className={editable ? "w-[15%]" : foreign ? "w-[15%]" : "w-[18%]"} />
          {foreign ? <col className="w-[15%]" /> : null}
          {editable ? <col className={both ? "w-[9%]" : "w-[6%]"} /> : null}
        </colgroup>
        <thead>
          <tr>
            <SortTh label="#" />
            <SortTh label="Type" />
            <SortTh label="SBU" />
            <SortTh label="Service Offering / Product" />
            <SortTh label={withRevenue ? "Revenue allocation" : "Description"} />
            <SortTh label={foreign ? `Value (${currency})` : "Value"} right />
            {foreign ? <SortTh label={`Value (${REPORTING_CURRENCY})`} right /> : null}
            {editable ? <th className="px-2.5 py-2.5 last:pr-6"><span className="sr-only">Actions</span></th> : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.key}
              className={cn("border-b border-line-soft", invalidRows?.has(r.key) ? "bg-danger-wash" : unscheduled(r) && "bg-warning-wash", r.dropped && "text-ink-muted line-through")}
            >
              <td className={cn(TD, "text-ink-muted tabular-nums")}>{r.number}</td>
              <td className={TD}>
                <span className={cn("rounded-sm px-1.5 py-0.5 text-xs font-semibold", r.type === "Product" ? "bg-brand-soft text-brand-dark" : "bg-info-soft text-forecast-commit")}>
                  {LINE_ITEM_TYPE_LABEL[r.type]}
                </span>
              </td>
              <td className={cn(TD, "truncate text-ink-body")} title={r.sbu}>{r.sbu || <span className="text-danger">Missing</span>}</td>
              <td className={cn(TD, "truncate font-medium text-ink")} title={r.sold}>{r.sold || <span className="font-normal text-danger">Missing</span>}</td>
              {withRevenue ? (
                <td className={cn(TD, "truncate")} title={r.dropped ? `Dropped: ${r.dropped.reason}` : unscheduled(r) ? "Part of the line's revenue is not yet allocated; the system holds it as a placeholder." : "All of the line's revenue is allocated."}>
                  {r.dropped ? (
                    <span className="rounded-sm bg-danger-wash px-1.5 py-0.5 text-xs font-semibold text-danger no-underline">Dropped</span>
                  ) : r.revenue ? (
                    <span className="inline-flex items-center gap-2 no-underline">
                      <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-semibold", unscheduled(r) ? "bg-warning-wash text-warning" : "bg-success-soft text-success")}>
                        {unscheduled(r) ? "Pending" : "Allocated"}
                      </span>
                      {onAllocate ? (
                        <GatedButton
                          reason={allocateReason ?? null}
                          variant="outline"
                          size="icon-sm"
                          className={allocateReason ? undefined : "border-brand-border bg-brand-wash text-link hover:bg-info-soft"}
                          aria-label={`${unscheduled(r) ? "Allocate" : "Edit"} revenue allocation for line ${r.number}`}
                          title={allocateReason ? undefined : unscheduled(r) ? "Allocate revenue" : "Edit revenue allocation"}
                          onClick={() => onAllocate(r.key)}
                        >
                          {allocateReason ? <Lock className="size-3.5" /> : <Split className="size-3.5" />}
                        </GatedButton>
                      ) : null}
                    </span>
                  ) : (
                    "—"
                  )}
                </td>
              ) : (
                <td className={cn(TD, "truncate text-ink-muted")} title={r.dropped ? `Dropped: ${r.dropped.reason}` : r.description}>
                  {r.dropped ? <span className="mr-1 rounded-sm bg-danger-wash px-1.5 py-0.5 text-xs font-semibold text-danger no-underline">Dropped</span> : null}
                  {r.description || "—"}
                </td>
              )}
              <td className={cn(TD, "text-right font-semibold text-ink tabular-nums")}>{formatMoney(r.value, currency, false)}</td>
              {foreign ? <td className={cn(TD, "text-right text-ink-body tabular-nums")}>{formatMoney(r.usd, REPORTING_CURRENCY, false)}</td> : null}
              {onDrop ? (
                <td className={cn(TD, "whitespace-nowrap text-right")}>
                  {onEdit && !r.dropped ? (
                    <GatedButton reason={editReason ?? null} variant="ghost" size="icon-sm" aria-label={`Edit line ${r.number}`} title={editReason ? undefined : `Edit line ${r.number}`} onClick={() => onEdit(r.key)}>
                      {editReason ? <Lock className="size-3.5" /> : <Pencil className="size-3.5" />}
                    </GatedButton>
                  ) : null}
                  {r.dropped ? (
                    <GatedButton reason={dropReason ?? null} variant="ghost" size="icon-sm" aria-label={`Restore line ${r.number}`} title={dropReason ? undefined : `Restore line ${r.number}`} onClick={() => onRestore?.(r.key)}>
                      {dropReason ? <Lock className="size-3.5" /> : <RotateCcw className="size-3.5" />}
                    </GatedButton>
                  ) : (
                    <GatedButton reason={dropReason ?? null} variant="ghost" size="icon-sm" aria-label={`Drop line ${r.number}`} title={dropReason ? undefined : `Drop line ${r.number}: did not materialise`} onClick={() => onDrop(r.key)}>
                      {dropReason ? <Lock className="size-3.5" /> : <Ban className="size-3.5" />}
                    </GatedButton>
                  )}
                </td>
              ) : onEdit ? (
                <td className={cn(TD, "text-right")}>
                  <GatedButton reason={editReason ?? null} variant="ghost" size="icon-sm" aria-label={`Edit line ${r.number}`} title={editReason ? undefined : `Edit line ${r.number}`} onClick={() => onEdit(r.key)}>
                    {editReason ? <Lock className="size-3.5" /> : <Pencil className="size-3.5" />}
                  </GatedButton>
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={5} className="py-3.5 pb-[18px] pl-6 font-semibold text-ink">
              {differs ? "Total of lines" : "Total"}{" "}
              <span className={cn("font-normal", differs ? "text-warning" : "text-ink-muted")}>
                {differs
                  ? `differs from the estimated value ${formatMoney(header.value, currency, false)}${foreign ? ` (${formatMoney(header.usd)})` : ""}`
                  : "= estimated value"}
              </span>
            </td>
            <td className="py-3.5 pr-2.5 pb-[18px] text-right font-semibold text-ink tabular-nums">{formatMoney(total, currency, false)}</td>
            {foreign ? <td className="py-3.5 pr-2.5 pb-[18px] text-right font-semibold text-ink tabular-nums">{formatMoney(totalUsd, REPORTING_CURRENCY, false)}</td> : null}
            {editable ? <td /> : null}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

/** The New and Edit pages' lines: a table with Add Opportunity Line and Edit. New: a popup, saved with the form.
 *  With `record` (a saved opportunity) the drawer saves each line at once with its revenue (`LineCommitDrawer`).
 *  `saved` (Edit) keeps a saved line's inactive values selectable; `lockReason` disables Add / Edit. */
export function LineDraftList({
  rows,
  onChange,
  currency,
  rate,
  invalid = false,
  saved = [],
  lockReason = null,
  record,
}: {
  rows: LineDraft[];
  onChange: (rows: LineDraft[]) => void;
  currency: string;
  rate: number;
  invalid?: boolean;
  saved?: LineItem[];
  lockReason?: string | null;
  record?: Opportunity;
}) {
  const structure = useSalesStructure().data;
  // The popup: "new" adds a line, otherwise the index of the line being edited.
  const [editing, setEditing] = React.useState<number | "new" | null>(null);
  const name = (code: string, id: string) => byCode(structure, code)?.values.find((v) => v.id === id)?.name ?? "";
  const shown = rows.map((r, i) => ({
    key: String(i), number: i + 1, type: r.item_type, sbu: name("SBU", r.sbu_value_id), sold: soldName(structure, r),
    description: r.description, value: lineDraftValue(r), usd: currency === REPORTING_CURRENCY ? lineDraftValue(r) : lineDraftUsd(r, rate),
    // A saved record shows how each line's revenue is scheduled instead of the description.
    revenue: record && r.id ? { system: saved.find((l) => l.id === r.id)?.system_total ?? 0 } : undefined,
  }));
  const bad = new Set(invalid ? rows.flatMap((r, i) => (lineDraftProblem(r) ? [String(i)] : [])) : []);
  const editingRow = typeof editing === "number" ? rows[editing] : undefined;
  return (
    <div className="flex flex-col gap-3">
      {rows.length ? (
        <div className="-mx-5 sm:-mx-6">
          <LinesTable rows={shown} currency={currency} invalidRows={bad} editReason={lockReason} onEdit={(k) => setEditing(Number(k))} />
        </div>
      ) : (
        <EmptyState>Add at least one line: what is being sold and its value.</EmptyState>
      )}
      <div>
        <GatedButton type="button" reason={lockReason} onClick={() => setEditing("new")}>
          {lockReason ? <Lock className="size-3.5" /> : <Plus className="size-3.5" />} Add Opportunity Line
        </GatedButton>
      </div>
      {editing !== null && record ? (
        <LineCommitDrawer
          key={String(editing)}
          si={record}
          rows={rows}
          index={editing}
          currency={currency}
          rate={rate}
          was={editingRow?.id ? saved.find((l) => l.id === editingRow.id) : undefined}
          onClose={() => setEditing(null)}
        />
      ) : editing !== null ? (
        <LineDialog
          initial={editingRow ?? blankLine(rows[rows.length - 1]?.sbu_value_id ?? "")}
          title={editingRow ? `Edit line ${(editing as number) + 1}` : "Add Opportunity Line"}
          currency={currency}
          rate={rate}
          was={editingRow?.id ? saved.find((l) => l.id === editingRow.id) : undefined}
          saveLabel={editingRow ? "Save line" : "Add Opportunity Line"}
          onSave={(d) => {
            onChange(editingRow ? rows.map((r, j) => (j === editing ? d : r)) : [...rows, d]);
            setEditing(null);
          }}
          onRemove={editingRow ? () => {
            onChange(rows.filter((_, j) => j !== editing));
            setEditing(null);
          } : undefined}
          removeReason={rows.length === 1 ? "An opportunity needs at least one line." : null}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </div>
  );
}

/** A saved record's line in a right drawer: the line's fields, then the revenue a new value moves (live), saved
 *  together at once (PATCH with every line). Remove line saves at once too. */
export function LineCommitDrawer({
  si,
  rows,
  index,
  currency,
  rate,
  was,
  onClose,
}: {
  si: Opportunity;
  rows: LineDraft[];
  index: number | "new";
  currency: string;
  rate: number;
  was?: LineItem;
  onClose: () => void;
}) {
  const banner = usePageBanner();
  const update = useUpdateOpportunity();
  const editingRow = typeof index === "number" ? rows[index] : undefined;
  const [draft, setDraft] = React.useState<LineDraft>(() => editingRow ?? blankLine(rows[rows.length - 1]?.sbu_value_id ?? ""));
  const [invalid, setInvalid] = React.useState(false);
  const [confirmRemove, setConfirmRemove] = React.useState(false);
  const errors = invalid ? lineDraftErrors(draft) : {};
  const next = editingRow ? rows.map((r, j) => (j === index ? draft : r)) : [...rows, draft];
  // Only a saved line's new value moves revenue; the check waits until the line is complete (the API needs it whole).
  const moves = !!editingRow?.id && !lineDraftProblem(draft) && lineDraftValue(draft) !== lineDraftValue(editingRow);
  const live = useLiveImpact(si.id, moves ? { line_items: next.map(toLineInput) } : null);
  const label = editingRow ? `line ${(index as number) + 1}` : "the new line";

  const [confirming, setConfirming] = React.useState<{ revenue: { rows: { id: string; revenue_date: string; amount: number }[]; stamp: string } | null } | null>(null);
  const commit = (lines: LineDraft[], revenue: { rows: { id: string; revenue_date: string; amount: number }[]; stamp: string } | null, done: string, reason?: string) =>
    update.mutate(
      { id: si.id, line_items: lines.map(toLineInput), ...(revenue ? { revenue_rows: revenue.rows, revenue_stamp: revenue.stamp } : {}), ...(reason ? { change_reason: reason } : {}) },
      {
        onSuccess: () => {
          banner.showSuccess(done);
          onClose();
        },
        onError: (err) => {
          if (err instanceof ApiError && err.code === "REVENUE_CHANGED") {
            banner.showWarning(err.message);
            live.refetch();
            return;
          }
          banner.showError(err instanceof ApiError ? err.message : "Could not save the line.");
        },
      },
    );
  const submit = () => {
    const bad = lineDraftProblem(draft);
    if (bad) {
      setInvalid(true);
      banner.showWarning(bad);
      requestAnimationFrame(() => document.querySelector("[data-slot=sheet-content] [aria-invalid=true]")?.scrollIntoView({ block: "center" }));
      return;
    }
    const revenue = live.confirm();
    if (revenue === false) return;
    // A saved line's new value is confirmed in a popup that records why (decision 2026-12-18).
    if (moves) {
      setConfirming({ revenue });
      return;
    }
    commit(next, revenue, editingRow ? `Line ${(index as number) + 1} saved${revenue ? " with its revenue" : ""}.` : "Line added.");
  };
  const removeReason = rows.length === 1 ? "An opportunity needs at least one line." : null;

  return (
    <FormDrawer
      title={editingRow ? `Edit line ${(index as number) + 1}` : "Add Opportunity Line"}
      description="Saved at once, with the revenue it moves; no other change on the page is saved with it."
      onClose={onClose}
      onSubmit={submit}
      pending={update.isPending}
      submitLabel={editingRow ? "Save line" : "Add line"}
      wide
      footerStart={
        editingRow ? (
          <Button type="button" variant="ghost" className="text-danger" disabled={!!removeReason || update.isPending} title={removeReason ?? undefined} onClick={() => setConfirmRemove(true)}>
            <Trash2 className="size-4" /> Remove line
          </Button>
        ) : null
      }
    >
      <div className="flex min-w-0 flex-col gap-4">
        <FormSection n={1} idPrefix="lcd" title={editingRow ? `Line ${(index as number) + 1}` : "New line"} note="What is being sold; the estimated value is the sum of the lines.">
          <LineFields r={draft} onPatch={(p) => setDraft((d) => ({ ...d, ...p }))} was={was} id="li-drawer" currency={currency} rate={rate} errors={errors} />
        </FormSection>
        <LiveImpactSection live={live} currency={currency} n={2} idPrefix="lcd" />
      </div>
      {confirming && editingRow ? (
        <ChangeReasonDialog
          changes={[{
            label: `Line ${(index as number) + 1} value`,
            from: formatMoney(lineDraftValue(editingRow), si.currency, false),
            to: formatMoney(lineDraftValue(draft), si.currency, false),
          }]}
          onCancel={() => setConfirming(null)}
          onConfirm={(reason) => {
            const revenue = confirming.revenue;
            setConfirming(null);
            commit(next, revenue, `Line ${(index as number) + 1} saved${revenue ? " with its revenue" : ""}.`, reason);
          }}
        />
      ) : null}
      <ConfirmationDialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title={`Remove ${label}?`}
        message="The line is removed at once and the estimated value recalculated."
        confirmLabel="Remove line"
        onConfirm={() => {
          setConfirmRemove(false);
          commit(rows.filter((_, j) => j !== index), null, `Line ${(index as number) + 1} removed.`);
        }}
      />
    </FormDrawer>
  );
}
