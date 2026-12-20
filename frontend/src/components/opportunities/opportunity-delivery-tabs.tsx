"use client";

import * as React from "react";
import { CalendarRange, Lock, Pencil, Plus, Trash2 } from "lucide-react";

import { ExportButton } from "@/components/forms/export-button";
import { ConfirmationDialog } from "@/components/forms/confirmation-dialog";
import { EmptyState } from "@/components/forms/empty-state";
import { ButtonSpinner, Field } from "@/components/forms/form-primitives";
import { GatedButton } from "@/components/forms/gated-button";
import { StatusBadge } from "@/components/forms/status-badge";
import { SortTh, TD } from "@/components/shared/glass-kit";
import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { ApiError } from "@/lib/api/client";
import { lookupsOf, useConfig } from "@/lib/api/config";
import { formatDayMonYear } from "@/lib/format-date";
import {
  LINE_ITEM_TYPE_LABEL,
  SYSTEM_REVENUE_TYPE,
  useLineItems,
  useRevenue,
  useSaleItems,
  useSaveRevenue,
  useSaveSaleItem,
  type LineItem,
  type Opportunity,
  type RevenueRow,
  type SaleItem,
} from "@/lib/api/opportunities";
import { REPORTING_CURRENCY, formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";

import { RevenuePlanDrawer } from "./revenue-plan-drawer";

// The opportunity's Revenue and Sale Items tabs (decision 2026-11-29, docs/REQUIREMENTS.md "Opportunities"):
// - Revenue: the revenue projection people enter (line, milestone description and type, revenue date, milestone
//   amount). The status follows the stage and Remarks are hidden for now (both decisions 2026-12-16). What they haven't scheduled sits on hidden system rows, one per line, which reports count but this tab
//   never lists (decision 2026-12-16). The API refuses rows above the value (REVENUE_EXCEEDS_VALUE / _LINE).
// - Sale Items: what is actually delivered as per the order, from L1 (line or All, item type, optional quantity and
//   price, value, remarks).
// Revenue stays editable after Closed Won; Sale Items lock then (decision 2026-12-03). Closed Lost and an Inactive
// account lock both (API: services/opportunity_delivery.py). Designed by dev (docs/UI_REDESIGN.md register) until UX delivers a design.

const num = (v: string) => (v.trim() === "" ? null : Number(v));
const str = (v: number | null | undefined) => (v === null || v === undefined ? "" : String(v));

function lineLabel(lines: LineItem[], id: string | null): string {
  if (!id) return "All";
  const l = lines.find((x) => x.id === id);
  return l ? `${l.line_number} · ${l.item_type === "Product" ? l.product : l.offering}` : "All";
}

/** Each line, for the Opportunity line number picker. `emptyLabel`: "All" for Sale Items, a prompt where a line is
 * required. */
function LinePicker({ id, lines, value, emptyLabel, invalid, onChange }: {
  id: string; lines: LineItem[]; value: string; emptyLabel: string; invalid?: boolean; onChange: (v: string) => void;
}) {
  return (
    <NativeSelect id={id} aria-invalid={invalid ? true : undefined} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{emptyLabel}</option>
      {lines.map((l) => (
        <option key={l.id} value={l.id}>
          Line {l.line_number} · {LINE_ITEM_TYPE_LABEL[l.item_type]} · {l.item_type === "Product" ? l.product : l.offering}
        </option>
      ))}
    </NativeSelect>
  );
}

function TabCard({ title, note, action, children }: { title: string; note: string; action: React.ReactNode; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="overflow-hidden rounded-card border border-glass-line bg-glass-card pt-5 shadow-card backdrop-blur-[var(--blur-card)] sm:pt-6">
      <div className="mb-4 flex flex-wrap items-start gap-3 px-5 sm:px-6">
        <div className="min-w-0">
          <h2 className="text-md font-semibold text-ink">{title}</h2>
          <p className="mt-1 text-xs text-ink-muted">{note}</p>
        </div>
        <div className="ml-auto">{action}</div>
      </div>
      {children}
    </section>
  );
}

function EditButton({ label, reason, onClick }: { label: string; reason: string | null; onClick: () => void }) {
  return (
    <GatedButton reason={reason} variant="ghost" size="icon-sm" aria-label={label} title={reason ? undefined : label} onClick={onClick}>
      {reason ? <Lock className="size-3.5" /> : <Pencil className="size-3.5" />}
    </GatedButton>
  );
}

/** The footer total and how it compares with the estimated value. `shortfall` words the part not covered, when being
 * below the value is normal (revenue). */
function Totals({ total, value, currency, label, usd, shortfall }: {
  total: number; value: number; currency: string; label: string; usd?: { total: number; value: number }; shortfall?: (amount: string) => string;
}) {
  const gap = value - total;
  return (
    <div className="flex flex-wrap items-center justify-end gap-x-5 gap-y-1 border-t border-line px-6 py-3.5 text-sm tabular-nums">
      <span className="text-ink-muted">
        Estimated value <b className="text-ink">{formatMoney(value, currency, false)}</b>
        {usd ? ` · ${formatMoney(usd.value)}` : ""}
      </span>
      <span className="text-ink-muted">
        {label} <b className="text-ink">{formatMoney(total, currency, false)}</b>
        {usd ? ` · ${formatMoney(usd.total)}` : ""}
      </span>
      {shortfall && gap >= 0.01 ? (
        <span className="text-ink-muted">{shortfall(formatMoney(gap, currency, false))}</span>
      ) : (
        <span className={cn(Math.abs(gap) >= 0.01 ? "font-semibold text-warning" : "text-success")}>
          {Math.abs(gap) < 0.01 ? "Matches the estimated value" : `${formatMoney(Math.abs(gap), currency, false)} ${gap > 0 ? "below" : "above"} the estimated value`}
        </span>
      )}
    </div>
  );
}

// --- Revenue ------------------------------------------------------------------------------------------------------

export function RevenueTab({ si, lockReason }: { si: Opportunity; lockReason: string | null }) {
  const revenue = useRevenue(si.id);
  const lines = useLineItems(si.id);
  const [editing, setEditing] = React.useState<RevenueRow | "new" | null>(null);
  const [planning, setPlanning] = React.useState(false);

  if (revenue.isLoading || lines.isLoading) return <LoadingState />;
  if (revenue.isError) return <QueryErrorState error={revenue.error} onRetry={() => revenue.refetch()} />;
  if (lines.isError) return <QueryErrorState error={lines.error} onRetry={() => lines.refetch()} />;
  const r = revenue.data!;
  const money = (v: number) => formatMoney(v, si.currency, false);
  const foreign = si.currency !== REPORTING_CURRENCY;
  // Only claim where reports put the rest when the hidden rows really hold all of it (not on a lost deal, nor on a
  // migrated schedule that is short of its value).
  const inReports = si.stage_type !== "lost" && Math.abs(r.auto_scheduled - r.unscheduled) < 0.01;
  const shortfall = (amount: string) => `${amount} not yet scheduled${inReports ? " (reports count it in the expected close quarter)" : ""}`;

  return (
    <TabCard
      title="Revenue"
      note="Revenue projection by date, for each opportunity line. Until a value is scheduled, reports count it in the expected close quarter."
      action={
        <div className="flex gap-2">
          <ExportButton
            size="sm"
            title={`${si.code} revenue`}
            columns={[
              { header: "Line", value: (x: RevenueRow) => x.line_number },
              { header: "Milestone description", value: (x) => x.description },
              { header: "Milestone type", value: (x) => x.revenue_type },
              { header: "Revenue date", value: (x) => formatDayMonYear(x.revenue_date) },
              { header: "Status", value: (x) => x.status },
              { header: `Milestone amount (${si.currency})`, value: (x) => x.amount, money: true },
              ...(foreign ? [{ header: `Milestone amount (${REPORTING_CURRENCY})`, value: (x: RevenueRow) => x.amount_usd, money: true }] : []),
            ]}
            rows={() => r.items}
            disabled={!r.items.length}
          />
          <GatedButton reason={lockReason} variant="outline" className="h-8" onClick={() => setPlanning(true)}>
            {lockReason ? <Lock className="size-3.5" /> : <CalendarRange className="size-3.5" />} Split revenue
          </GatedButton>
          <GatedButton reason={lockReason} variant="outline" className="h-8" onClick={() => setEditing("new")}>
            {lockReason ? <Lock className="size-3.5" /> : <Plus className="size-3.5" />} Add revenue
          </GatedButton>
        </div>
      }
    >
      {r.items.length === 0 ? (
        <div className="px-5 pb-5 sm:px-6">
          <EmptyState>No revenue scheduled yet. Add when this opportunity&apos;s revenue is expected.</EmptyState>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] table-fixed border-collapse text-sm">
            <colgroup>
              <col className="w-[7%]" />
              <col className="w-[8%]" />
              <col className={foreign ? "w-[21%]" : "w-[27%]"} />
              <col className={foreign ? "w-[14%]" : "w-[17%]"} />
              <col className={foreign ? "w-[15%]" : "w-[17%]"} />
              <col className="w-[11%]" />
              <col className="w-[13%]" />
              {foreign ? <col className="w-[11%]" /> : null}
            </colgroup>
            <thead>
              <tr>
                {/* Lock / edit first (user decision 2026-12-03), so a row's state is seen before its figures. */}
                <th className="px-2.5 py-2.5 first:pl-6"><span className="sr-only">Actions</span></th>
                <SortTh label="Line" />
                <SortTh label="Milestone description" />
                <SortTh label="Milestone type" />
                <SortTh label="Revenue date" />
                <SortTh label="Status" />
                <SortTh label={foreign ? `Milestone amount (${si.currency})` : "Milestone amount"} right />
                {foreign ? <SortTh label={`Milestone amount (${REPORTING_CURRENCY})`} right /> : null}
              </tr>
            </thead>
            <tbody>
              {r.items.map((row) => (
                <tr key={row.id} className="border-b border-line-soft last:border-b-0">
                  <td className={TD}>
                    <EditButton
                      label={`Edit revenue row ${row.sr_no}`}
                      reason={lockReason}
                      onClick={() => setEditing(row)}
                    />
                  </td>
                  <td className={cn(TD, "text-ink-muted tabular-nums")}>{row.line_number ?? "—"}</td>
                  <td className={TD}>
                    <div className="truncate font-medium text-ink" title={row.description ?? ""}>{row.description || "—"}</div>
                  </td>
                  <td className={cn(TD, "truncate text-ink-body")}>{row.revenue_type || "—"}</td>
                  <td className={cn(TD, "truncate tabular-nums")}>{formatDayMonYear(row.revenue_date)}</td>
                  <td className={TD}><StatusBadge value={row.status} /></td>
                  <td className={cn(TD, "text-right font-semibold text-ink tabular-nums")}>{money(row.amount)}</td>
                  {foreign ? <td className={cn(TD, "text-right text-ink-body tabular-nums")}>{formatMoney(row.amount_usd, REPORTING_CURRENCY, false)}</td> : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Totals total={r.total} value={r.estimated_value} currency={si.currency} label="Scheduled revenue" shortfall={shortfall} usd={foreign ? { total: r.total_usd, value: r.estimated_value_usd } : undefined} />
      {editing ? <RevenueDialog si={si} lines={(lines.data ?? []).filter((l) => l.status !== "Dropped")} row={editing === "new" ? null : editing} onClose={() => setEditing(null)} /> : null}
      {planning ? <RevenuePlanDrawer si={si} lines={(lines.data ?? []).filter((l) => l.status !== "Dropped")} rows={r.items} onClose={() => setPlanning(false)} /> : null}
    </TabCard>
  );
}

type RevenueDraft = {
  line_item_id: string;
  description: string;
  revenue_type_id: string;
  revenue_date: string;
  amount: string;
  remarks: string; // no field for now; sent back as stored so an edit doesn't wipe it
};

function revenueDraft(row: RevenueRow | null, lines: LineItem[]): RevenueDraft {
  return {
    line_item_id: row?.line_item_id ?? (lines.length === 1 ? lines[0].id : ""),
    description: row?.description ?? "",
    revenue_type_id: row?.revenue_type_id ?? "",
    revenue_date: row?.revenue_date ?? "",
    amount: row ? String(row.amount) : "",
    remarks: row?.remarks ?? "",
  };
}

function revenueErrors(d: RevenueDraft): Partial<Record<keyof RevenueDraft, string>> {
  const e: Partial<Record<keyof RevenueDraft, string>> = {};
  if (!d.line_item_id) e.line_item_id = "Select the line.";
  if (!d.description.trim()) e.description = "Describe the milestone.";
  if (!d.revenue_type_id) e.revenue_type_id = "Select the milestone type.";
  if (!d.revenue_date) e.revenue_date = "Select the revenue date.";
  if (d.amount.trim() === "" || Number(d.amount) < 0) e.amount = "Enter the milestone amount (0 or more).";
  return e;
}

function RevenueDialog({ si, lines, row, onClose }: { si: Opportunity; lines: LineItem[]; row: RevenueRow | null; onClose: () => void }) {
  const cfg = useConfig().data;
  const save = useSaveRevenue();
  const banner = usePageBanner();
  const [d, setD] = React.useState<RevenueDraft>(() => revenueDraft(row, lines));
  const [invalid, setInvalid] = React.useState(false);
  const [confirmRemove, setConfirmRemove] = React.useState(false);
  const set = (p: Partial<RevenueDraft>) => setD((x) => ({ ...x, ...p }));
  const errors = invalid ? revenueErrors(d) : {};
  // System Generated belongs to the system row only (the API refuses it on people's rows).
  const types = lookupsOf(cfg, "REVENUE_STREAM", true).filter(
    (l) => (l.is_active || l.id === row?.revenue_type_id) && l.label !== SYSTEM_REVENUE_TYPE,
  );

  const done = (message: string) => ({
    onSuccess: () => {
      banner.showSuccess(message);
      onClose();
    },
    onError: (err: Error) => banner.showError(err instanceof ApiError ? err.message : "Could not save the revenue."),
  });
  const submit = () => {
    const bad = revenueErrors(d);
    if (Object.keys(bad).length) {
      setInvalid(true);
      banner.showWarning("Please complete all required fields.");
      requestAnimationFrame(() => document.querySelector("[data-slot=dialog-content] [aria-invalid=true]")?.scrollIntoView({ block: "center" }));
      return;
    }
    const body = {
      line_item_id: d.line_item_id, description: d.description.trim(), revenue_type_id: d.revenue_type_id,
      revenue_date: d.revenue_date, amount: Number(d.amount), remarks: d.remarks.trim() || null,
    };
    save.mutate({ id: si.id, rowId: row?.id, body }, done(row ? "Revenue row saved." : "Revenue added."));
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !save.isPending && onClose()}>
      <DialogContent className="max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{row ? "Edit revenue" : "Add revenue"}</DialogTitle>
          <DialogDescription>
            A projected revenue amount of one line on a date. A line&apos;s revenue can&apos;t exceed its value.
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 gap-x-4 gap-y-4 sm:grid-cols-2">
          <Field label="Opportunity line" htmlFor="rv-line" required error={errors.line_item_id}>
            <LinePicker id="rv-line" lines={lines} value={d.line_item_id} emptyLabel="Select…" invalid={!!errors.line_item_id} onChange={(v) => set({ line_item_id: v })} />
          </Field>
          <Field label="Milestone type" htmlFor="rv-type" required error={errors.revenue_type_id}>
            <NativeSelect id="rv-type" aria-invalid={errors.revenue_type_id ? true : undefined} value={d.revenue_type_id} onChange={(e) => set({ revenue_type_id: e.target.value })}>
              <option value="">Select…</option>
              {types.map((t) => (
                <option key={t.id} value={t.id}>{t.label}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Milestone description" htmlFor="rv-desc" required error={errors.description} className="sm:col-span-2">
            <Input id="rv-desc" aria-invalid={errors.description ? true : undefined} className="h-10" maxLength={300} value={d.description} placeholder="e.g. Implementation milestone 1" onChange={(e) => set({ description: e.target.value })} />
          </Field>
          <Field label="Revenue date" htmlFor="rv-date" required error={errors.revenue_date}>
            <Input id="rv-date" type="date" aria-invalid={errors.revenue_date ? true : undefined} className="h-10" value={d.revenue_date} onChange={(e) => set({ revenue_date: e.target.value })} />
          </Field>
          <Field label="Milestone amount" htmlFor="rv-amount" required error={errors.amount} hint={si.currency}>
            <Input id="rv-amount" aria-invalid={errors.amount ? true : undefined} className="h-10" type="number" min={0} value={d.amount} onChange={(e) => set({ amount: e.target.value })} />
          </Field>
          <Field label="Status" htmlFor="rv-status" hint="Set by the stage">
            <Input id="rv-status" className="h-10" readOnly value={row?.status === "Recognized" ? row.status : si.stage_type === "won" ? "Confirmed" : "Projected"} />
          </Field>
          {row?.milestone || row?.payment_term ? (
            <p className="text-xs text-ink-muted sm:col-span-2">
              From Salesforce: {[row.milestone && `milestone ${row.milestone}`, row.payment_term && `payment term ${row.payment_term}`].filter(Boolean).join(" · ")}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          {row ? (
            <Button type="button" variant="ghost" className="mr-auto text-danger" disabled={save.isPending} onClick={() => setConfirmRemove(true)}>
              <Trash2 className="size-4" /> Remove
            </Button>
          ) : null}
          <Button type="button" variant="outline" onClick={onClose} disabled={save.isPending}>Cancel</Button>
          <Button type="button" onClick={submit} disabled={save.isPending}>{save.isPending ? <ButtonSpinner /> : null}{row ? "Save" : "Add revenue"}</Button>
        </DialogFooter>
        {row ? (
          <ConfirmationDialog
            open={confirmRemove}
            onOpenChange={setConfirmRemove}
            title="Remove this revenue row?"
            message={`${row.description || "The row"} (${formatDayMonYear(row.revenue_date)}) is removed from the projection.`}
            confirmLabel="Remove"
            onConfirm={() => {
              setConfirmRemove(false);
              save.mutate({ id: si.id, rowId: row.id, remove: true }, done("Revenue row removed."));
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

// --- Sale Items ---------------------------------------------------------------------------------------------------

export function SaleItemsTab({ si, lockReason }: { si: Opportunity; lockReason: string | null }) {
  const sale = useSaleItems(si.id);
  const lines = useLineItems(si.id);
  const [editing, setEditing] = React.useState<SaleItem | "new" | null>(null);

  if (sale.isLoading || lines.isLoading) return <LoadingState />;
  if (sale.isError) return <QueryErrorState error={sale.error} onRetry={() => sale.refetch()} />;
  if (lines.isError) return <QueryErrorState error={lines.error} onRetry={() => lines.refetch()} />;
  const s = sale.data!;
  // The stage rule comes from the API (L1 onwards); the lock (rights, lost, Inactive account) from the record.
  const reason = lockReason ?? s.reason;
  const money = (v: number | null) => (v === null ? <span className="text-ink-muted">—</span> : formatMoney(v, si.currency, false));

  return (
    <TabCard
      title="Sale Items"
      note="What is actually delivered as per the order, from L1 (Commit) onwards."
      action={
        <div className="flex gap-2">
          <ExportButton
            size="sm"
            title={`${si.code} sale items`}
            columns={[
              { header: "#", value: (x: SaleItem) => x.sr_no },
              { header: "Opportunity line", value: (x) => lineLabel(lines.data ?? [], x.line_item_id) },
              { header: "Item type", value: (x) => x.item_type },
              { header: "Qty", value: (x) => x.quantity },
              { header: `Price (${si.currency})`, value: (x) => x.unit_price, money: true },
              { header: `Value (${si.currency})`, value: (x) => x.value, money: true },
              { header: "Remarks", value: (x) => x.remarks },
            ]}
            rows={() => s.items}
            disabled={!s.items.length}
          />
          <GatedButton reason={reason} variant="outline" className="h-8" onClick={() => setEditing("new")}>
            {reason ? <Lock className="size-3.5" /> : <Plus className="size-3.5" />} Add sale item
          </GatedButton>
        </div>
      }
    >
      {s.items.length === 0 ? (
        <div className="px-5 pb-5 sm:px-6">
          <EmptyState>{s.open ? "No sale items yet. Add what is delivered as per the order." : s.reason}</EmptyState>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] table-fixed border-collapse text-sm">
            <colgroup>
              <col className="w-[7%]" />
              <col className="w-[5%]" />
              <col className="w-[20%]" />
              <col className="w-[17%]" />
              <col className="w-[9%]" />
              <col className="w-[14%]" />
              <col className="w-[14%]" />
              <col className="w-[14%]" />
            </colgroup>
            <thead>
              <tr>
                {/* Lock / edit first, as on the Revenue tab (user decision 2026-12-03). */}
                <th className="px-2.5 py-2.5 first:pl-6"><span className="sr-only">Actions</span></th>
                <SortTh label="#" />
                <SortTh label="Opportunity line" />
                <SortTh label="Item type" />
                <SortTh label="Qty" right />
                <SortTh label="Price" right />
                <SortTh label="Value" right />
                <SortTh label="Remarks" />
              </tr>
            </thead>
            <tbody>
              {s.items.map((row) => (
                <tr key={row.id} className="border-b border-line-soft last:border-b-0">
                  <td className={TD}>
                    <EditButton label={`Edit sale item ${row.sr_no}`} reason={reason} onClick={() => setEditing(row)} />
                  </td>
                  <td className={cn(TD, "text-ink-muted tabular-nums")}>{row.sr_no}</td>
                  <td className={cn(TD, "truncate")} title={lineLabel(lines.data ?? [], row.line_item_id)}>{lineLabel(lines.data ?? [], row.line_item_id)}</td>
                  <td className={cn(TD, "truncate font-medium text-ink")}>{row.item_type}</td>
                  <td className={cn(TD, "text-right tabular-nums")}>{row.quantity ?? <span className="text-ink-muted">—</span>}</td>
                  <td className={cn(TD, "text-right tabular-nums")}>{money(row.unit_price)}</td>
                  <td className={cn(TD, "text-right font-semibold text-ink tabular-nums")}>{money(row.value)}</td>
                  <td className={cn(TD, "truncate text-ink-muted")} title={row.remarks ?? ""}>{row.remarks || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Totals total={s.total} value={s.estimated_value} currency={si.currency} label="Sale items" />
      {editing ? <SaleItemDialog si={si} lines={(lines.data ?? []).filter((l) => l.status !== "Dropped")} row={editing === "new" ? null : editing} onClose={() => setEditing(null)} /> : null}
    </TabCard>
  );
}

type SaleDraft = { line_item_id: string; item_type_id: string; quantity: string; unit_price: string; value: string; remarks: string };

function SaleItemDialog({ si, lines, row, onClose }: { si: Opportunity; lines: LineItem[]; row: SaleItem | null; onClose: () => void }) {
  const cfg = useConfig().data;
  const save = useSaveSaleItem();
  const banner = usePageBanner();
  const [d, setD] = React.useState<SaleDraft>({
    line_item_id: row?.line_item_id ?? "", item_type_id: row?.item_type_id ?? "", quantity: str(row?.quantity),
    unit_price: str(row?.unit_price), value: row ? String(row.value) : "", remarks: row?.remarks ?? "",
  });
  const [invalid, setInvalid] = React.useState(false);
  const [confirmRemove, setConfirmRemove] = React.useState(false);
  const set = (p: Partial<SaleDraft>) => setD((x) => ({ ...x, ...p }));
  const types = lookupsOf(cfg, "SALES_ITEM_CATEGORY", true).filter((l) => l.is_active || l.id === row?.item_type_id);
  const errs = {
    item_type_id: !d.item_type_id ? "Select the item type." : undefined,
    value: d.value.trim() === "" || Number(d.value) < 0 ? "Enter the value (0 or more)." : undefined,
  };
  const errors: Partial<typeof errs> = invalid ? errs : {};
  // Quantity × price suggests the value; the value stays what the user enters (it is the mandatory one).
  const product = d.quantity && d.unit_price ? Number(d.quantity) * Number(d.unit_price) : null;

  const done = (message: string) => ({
    onSuccess: () => {
      banner.showSuccess(message);
      onClose();
    },
    onError: (err: Error) => banner.showError(err instanceof ApiError ? err.message : "Could not save the sale item."),
  });
  const submit = () => {
    if (errs.item_type_id || errs.value) {
      setInvalid(true);
      banner.showWarning("Please complete all required fields.");
      return;
    }
    const body = {
      line_item_id: d.line_item_id || null, item_type_id: d.item_type_id, quantity: num(d.quantity), unit_price: num(d.unit_price),
      value: Number(d.value), remarks: d.remarks.trim() || null,
    };
    save.mutate({ id: si.id, rowId: row?.id, body }, done(row ? "Sale item saved." : "Sale item added."));
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !save.isPending && onClose()}>
      <DialogContent className="max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{row ? `Edit sale item ${row.sr_no}` : "Add sale item"}</DialogTitle>
          <DialogDescription>What is actually delivered as per the order.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 gap-x-4 gap-y-4 sm:grid-cols-2">
          <Field label="Opportunity line" htmlFor="sa-line">
            <LinePicker id="sa-line" lines={lines} value={d.line_item_id} emptyLabel="All (whole opportunity)" onChange={(v) => set({ line_item_id: v })} />
          </Field>
          <Field label="Item type" htmlFor="sa-type" required error={errors.item_type_id}>
            <NativeSelect id="sa-type" aria-invalid={errors.item_type_id ? true : undefined} value={d.item_type_id} onChange={(e) => set({ item_type_id: e.target.value })}>
              <option value="">Select…</option>
              {types.map((t) => (
                <option key={t.id} value={t.id}>{t.label}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Quantity" htmlFor="sa-qty">
            <Input id="sa-qty" className="h-10" type="number" min={0} value={d.quantity} onChange={(e) => set({ quantity: e.target.value })} />
          </Field>
          <Field label="Price" htmlFor="sa-price" hint="Unit price">
            <Input id="sa-price" className="h-10" type="number" min={0} value={d.unit_price} onChange={(e) => set({ unit_price: e.target.value })} />
          </Field>
          <Field label="Value" htmlFor="sa-value" required error={errors.value} hint={product !== null && String(product) !== d.value ? `Quantity × price = ${formatMoney(product, si.currency, false)}` : si.currency}>
            <div className="flex items-center gap-2">
              <Input id="sa-value" aria-invalid={errors.value ? true : undefined} className="h-10" type="number" min={0} value={d.value} onChange={(e) => set({ value: e.target.value })} />
              {product !== null && String(product) !== d.value ? (
                <button type="button" className="flex-none text-xs font-medium text-link hover:underline" onClick={() => set({ value: String(product) })}>
                  Use
                </button>
              ) : null}
            </div>
          </Field>
          <Field label="Remarks" htmlFor="sa-remarks">
            <Input id="sa-remarks" className="h-10" maxLength={1000} value={d.remarks} onChange={(e) => set({ remarks: e.target.value })} />
          </Field>
        </div>
        <DialogFooter>
          {row ? (
            <Button type="button" variant="ghost" className="mr-auto text-danger" disabled={save.isPending} onClick={() => setConfirmRemove(true)}>
              <Trash2 className="size-4" /> Remove
            </Button>
          ) : null}
          <Button type="button" variant="outline" onClick={onClose} disabled={save.isPending}>Cancel</Button>
          <Button type="button" onClick={submit} disabled={save.isPending}>{save.isPending ? <ButtonSpinner /> : null}{row ? "Save" : "Add sale item"}</Button>
        </DialogFooter>
        {row ? (
          <ConfirmationDialog
            open={confirmRemove}
            onOpenChange={setConfirmRemove}
            title={`Remove sale item ${row.sr_no}?`}
            message={`${row.item_type} worth ${formatMoney(row.value, si.currency, false)} is removed.`}
            confirmLabel="Remove"
            onConfirm={() => {
              setConfirmRemove(false);
              save.mutate({ id: si.id, rowId: row.id, remove: true }, done("Sale item removed."));
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
