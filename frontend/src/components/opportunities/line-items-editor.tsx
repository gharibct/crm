"use client";

import * as React from "react";
import { Lock, Pencil, Plus, RotateCcw, Trash2, Ban } from "lucide-react";

import { ChoiceChips } from "@/components/forms/choice-chips";
import { ClassificationValueCombo } from "@/components/forms/classification-value-combo";
import { ConfirmationDialog } from "@/components/forms/confirmation-dialog";
import { EmptyState } from "@/components/forms/empty-state";
import { ButtonSpinner, Field } from "@/components/forms/form-primitives";
import { GatedButton } from "@/components/forms/gated-button";
import { SortTh, TD } from "@/components/shared/glass-kit";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { LINE_ITEM_TYPE_LABEL, type LineItem, type LineItemInput, type LineItemType } from "@/lib/api/opportunities";
import { byCode, extraLineClassifications, selectableValues, useSalesStructure, type SalesStructure } from "@/lib/api/sales-structure";
import { REPORTING_CURRENCY, atRate, formatMoney, formatRate } from "@/lib/money";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";

// What an opportunity sells (decisions 2026-11-27 and 2026-11-29, docs/REQUIREMENTS.md "Opportunity line items"):
// each line is a Product or a Service, with its SBU, the Product / Service Offering, a description and a value; the
// estimated value is the sum of the lines. Lines are a table with Add and Edit (a popup) on the New and Edit pages,
// saved with the form; the record's Overview shows them read-only (no Line items tab, decision 2026-12-01). Quantity, unit price, revenue stream, ARR and remarks are no longer entered (Salesforce values are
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

/** The lines table (New page and record): #, type, SBU, what is sold, description, value, edit; total = estimated value.
 *  Without `onEdit` it is read-only (no edit column), as on the record's Overview. */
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
}: {
  /** `dropped` lines stay visible (struck through, with why) but are not in the total. */
  rows: {
    key: string; number: number; type: LineItemType; sbu: string; sold: string; description: string; value: number; usd: number;
    dropped?: { reason: string } | null;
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
}) {
  const total = rows.reduce((a, r) => a + (r.dropped ? 0 : r.value), 0);
  const totalUsd = rows.reduce((a, r) => a + (r.dropped ? 0 : r.usd), 0);
  const foreign = currency !== REPORTING_CURRENCY;
  const differs = !!header && (Math.abs(header.value - total) > 0.5 || (foreign && Math.abs(header.usd - totalUsd) > 0.5));
  const editable = !!onEdit || !!onDrop;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[760px] table-fixed border-collapse text-sm">
        <colgroup>
          <col className="w-[5%]" />
          <col className="w-[11%]" />
          <col className="w-[17%]" />
          <col className={foreign ? "w-[20%]" : "w-[24%]"} />
          <col className={foreign ? (editable ? "w-[14%]" : "w-[17%]") : editable ? "w-[22%]" : "w-[25%]"} />
          <col className={editable ? "w-[15%]" : foreign ? "w-[15%]" : "w-[18%]"} />
          {foreign ? <col className="w-[15%]" /> : null}
          {editable ? <col className="w-[6%]" /> : null}
        </colgroup>
        <thead>
          <tr>
            <SortTh label="#" />
            <SortTh label="Type" />
            <SortTh label="SBU" />
            <SortTh label="Service Offering / Product" />
            <SortTh label="Description" />
            <SortTh label={foreign ? `Value (${currency})` : "Value"} right />
            {foreign ? <SortTh label={`Value (${REPORTING_CURRENCY})`} right /> : null}
            {editable ? <th className="px-2.5 py-2.5 last:pr-6"><span className="sr-only">Actions</span></th> : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className={cn("border-b border-line-soft", invalidRows?.has(r.key) && "bg-danger-wash", r.dropped && "text-ink-muted line-through")}>
              <td className={cn(TD, "text-ink-muted tabular-nums")}>{r.number}</td>
              <td className={TD}>
                <span className={cn("rounded-sm px-1.5 py-0.5 text-xs font-semibold", r.type === "Product" ? "bg-brand-soft text-brand-dark" : "bg-info-soft text-forecast-commit")}>
                  {LINE_ITEM_TYPE_LABEL[r.type]}
                </span>
              </td>
              <td className={cn(TD, "truncate text-ink-body")} title={r.sbu}>{r.sbu || <span className="text-danger">Missing</span>}</td>
              <td className={cn(TD, "truncate font-medium text-ink")} title={r.sold}>{r.sold || <span className="font-normal text-danger">Missing</span>}</td>
              <td className={cn(TD, "truncate text-ink-muted")} title={r.dropped ? `Dropped: ${r.dropped.reason}` : r.description}>
                {r.dropped ? <span className="mr-1 rounded-sm bg-danger-wash px-1.5 py-0.5 text-xs font-semibold text-danger no-underline">Dropped</span> : null}
                {r.description || "—"}
              </td>
              <td className={cn(TD, "text-right font-semibold text-ink tabular-nums")}>{formatMoney(r.value, currency, false)}</td>
              {foreign ? <td className={cn(TD, "text-right text-ink-body tabular-nums")}>{formatMoney(r.usd, REPORTING_CURRENCY, false)}</td> : null}
              {onDrop ? (
                <td className={cn(TD, "whitespace-nowrap text-right")}>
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

/** The New and Edit pages' lines: a table with Add Opportunity Line and Edit (popup); saved with the form.
 *  `saved` (Edit) keeps a saved line's inactive values selectable; `lockReason` disables Add / Edit. */
export function LineDraftList({
  rows,
  onChange,
  currency,
  rate,
  invalid = false,
  saved = [],
  lockReason = null,
}: {
  rows: LineDraft[];
  onChange: (rows: LineDraft[]) => void;
  currency: string;
  rate: number;
  invalid?: boolean;
  saved?: LineItem[];
  lockReason?: string | null;
}) {
  const structure = useSalesStructure().data;
  // The popup: "new" adds a line, otherwise the index of the line being edited.
  const [editing, setEditing] = React.useState<number | "new" | null>(null);
  const name = (code: string, id: string) => byCode(structure, code)?.values.find((v) => v.id === id)?.name ?? "";
  const shown = rows.map((r, i) => ({
    key: String(i), number: i + 1, type: r.item_type, sbu: name("SBU", r.sbu_value_id), sold: soldName(structure, r),
    description: r.description, value: lineDraftValue(r), usd: currency === REPORTING_CURRENCY ? lineDraftValue(r) : lineDraftUsd(r, rate),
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
      {editing !== null ? (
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
