"use client";

import * as React from "react";
import { Lock, Pencil, Plus, Trash2 } from "lucide-react";

import { ExportButton } from "@/components/forms/export-button";
import { ChoiceChips } from "@/components/forms/choice-chips";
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
import { currentFy, fyMonths, fyQuarters, lookupsOf, useConfig, type ConfigBundle } from "@/lib/api/config";
import {
  LINE_ITEM_TYPE_LABEL,
  REVENUE_STATUSES,
  SYSTEM_REVENUE_TYPE,
  useLineItems,
  useRevenue,
  useSaleItems,
  useSaveRevenue,
  useSaveSaleItem,
  type LineItem,
  type Opportunity,
  type RevenuePeriod,
  type RevenueRow,
  type RevenueStatus,
  type SaleItem,
} from "@/lib/api/opportunities";
import { REPORTING_CURRENCY, formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";

// The opportunity's Revenue and Sale Items tabs (decision 2026-11-29, docs/REQUIREMENTS.md "Opportunities"):
// - Revenue: the revenue projection (line or All, description, revenue type, FY month or quarter, value, status,
//   remarks). Its total always equals the estimated value (decision 2026-12-03): the API moves system generated rows
//   to take up any difference and refuses a change it can't absorb (REVENUE_EXCEEDS_VALUE / _LINE).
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

/** "All" plus each line, for the Opportunity line number picker. */
function LinePicker({ id, lines, value, onChange }: { id: string; lines: LineItem[]; value: string; onChange: (v: string) => void }) {
  return (
    <NativeSelect id={id} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">All (whole opportunity)</option>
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

const SYSTEM_ROW_REASON = "System generated: updated automatically as revenue is added, so it can't be edited or removed.";

function EditButton({ label, reason, onClick }: { label: string; reason: string | null; onClick: () => void }) {
  return (
    <GatedButton reason={reason} variant="ghost" size="icon-sm" aria-label={label} title={reason ? undefined : label} onClick={onClick}>
      {reason ? <Lock className="size-3.5" /> : <Pencil className="size-3.5" />}
    </GatedButton>
  );
}

/** The footer total and how it compares with the estimated value. */
function Totals({ total, value, currency, label, usd }: { total: number; value: number; currency: string; label: string; usd?: { total: number; value: number } }) {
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
      <span className={cn(Math.abs(gap) >= 0.01 ? "font-semibold text-warning" : "text-success")}>
        {Math.abs(gap) < 0.01 ? "Matches the estimated value" : `${formatMoney(Math.abs(gap), currency, false)} ${gap > 0 ? "below" : "above"} the estimated value`}
      </span>
    </div>
  );
}

// --- Revenue ------------------------------------------------------------------------------------------------------

export function RevenueTab({ si, lockReason }: { si: Opportunity; lockReason: string | null }) {
  const revenue = useRevenue(si.id);
  const lines = useLineItems(si.id);
  const [editing, setEditing] = React.useState<RevenueRow | "new" | null>(null);

  if (revenue.isLoading || lines.isLoading) return <LoadingState />;
  if (revenue.isError) return <QueryErrorState error={revenue.error} onRetry={() => revenue.refetch()} />;
  if (lines.isError) return <QueryErrorState error={lines.error} onRetry={() => lines.refetch()} />;
  const r = revenue.data!;
  const money = (v: number) => formatMoney(v, si.currency, false);
  const foreign = si.currency !== REPORTING_CURRENCY;

  return (
    <TabCard
      title="Revenue"
      note="Revenue projection by financial-year month or quarter, for a line or the whole opportunity. The total always equals the estimated value: the system generated row takes up what your rows don't cover."
      action={
        <div className="flex gap-2">
          <ExportButton
            size="sm"
            title={`${si.code} revenue`}
            columns={[
              { header: "Line", value: (x: RevenueRow) => x.line_number ?? "All" },
              { header: "Revenue", value: (x) => x.description },
              { header: "Type", value: (x) => x.revenue_type },
              { header: "Period", value: (x) => x.period_label },
              { header: "Financial year", value: (x) => x.fy_label },
              { header: "Status", value: (x) => x.status },
              { header: `Value (${si.currency})`, value: (x) => x.amount, money: true },
              ...(foreign ? [{ header: `Value (${REPORTING_CURRENCY})`, value: (x: RevenueRow) => x.amount_usd, money: true }] : []),
              { header: "Remarks", value: (x) => x.remarks },
            ]}
            rows={() => r.items}
            disabled={!r.items.length}
          />
          <GatedButton reason={lockReason} variant="outline" className="h-8" onClick={() => setEditing("new")}>
            {lockReason ? <Lock className="size-3.5" /> : <Plus className="size-3.5" />} Add revenue
          </GatedButton>
        </div>
      }
    >
      {r.items.length === 0 ? (
        <div className="px-5 pb-5 sm:px-6">
          <EmptyState>No revenue projected yet. Add when this opportunity&apos;s revenue is expected.</EmptyState>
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
                <SortTh label="Revenue" />
                <SortTh label="Type" />
                <SortTh label="Period" />
                <SortTh label="Status" />
                <SortTh label={foreign ? `Value (${si.currency})` : "Value"} right />
                {foreign ? <SortTh label={`Value (${REPORTING_CURRENCY})`} right /> : null}
              </tr>
            </thead>
            <tbody>
              {/* The system row first, always shown (decision 2026-12-03); then people's rows by period. */}
              {[...r.items.filter((x) => x.system_generated), ...r.items.filter((x) => !x.system_generated)].map((row) => (
                <tr key={row.id} className="border-b border-line-soft last:border-b-0">
                  <td className={TD}>
                    <EditButton
                      label={`Edit revenue row ${row.sr_no}`}
                      reason={lockReason ?? (row.system_generated ? SYSTEM_ROW_REASON : null)}
                      onClick={() => setEditing(row)}
                    />
                  </td>
                  <td className={cn(TD, "text-ink-muted tabular-nums")}>{row.line_number ?? "All"}</td>
                  <td className={TD}>
                    <div className="truncate font-medium text-ink" title={row.description ?? ""}>{row.description || "—"}</div>
                    {row.system_generated ? (
                      <div className="mt-0.5" title="Updated by the system as revenue is added, so the total stays the estimated value. Follows the expected close quarter.">
                        <StatusBadge value="System generated" />
                      </div>
                    ) : null}
                    {row.remarks ? <div className="mt-0.5 truncate text-xs text-ink-muted" title={row.remarks}>{row.remarks}</div> : null}
                  </td>
                  <td className={cn(TD, "truncate text-ink-body")}>{row.revenue_type || "—"}</td>
                  <td className={cn(TD, "truncate tabular-nums")} title={[row.period_label, row.fy_label].filter(Boolean).join(" · ")}>
                    {row.period_label}
                    <span className="block text-xs text-ink-muted">{[row.period_type, row.fy_label].filter(Boolean).join(" · ")}</span>
                  </td>
                  <td className={TD}><StatusBadge value={row.status} /></td>
                  <td className={cn(TD, "text-right font-semibold text-ink tabular-nums")}>{money(row.amount)}</td>
                  {foreign ? <td className={cn(TD, "text-right text-ink-body tabular-nums")}>{formatMoney(row.amount_usd, REPORTING_CURRENCY, false)}</td> : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Totals total={r.total} value={r.estimated_value} currency={si.currency} label="Projected revenue" usd={foreign ? { total: r.total_usd, value: r.estimated_value_usd } : undefined} />
      {editing ? <RevenueDialog si={si} lines={(lines.data ?? []).filter((l) => l.status !== "Dropped")} row={editing === "new" ? null : editing} onClose={() => setEditing(null)} /> : null}
    </TabCard>
  );
}

type RevenueDraft = {
  line_item_id: string;
  description: string;
  revenue_type_id: string;
  fy_id: string;
  period_type: RevenuePeriod;
  period: string;
  amount: string;
  status: RevenueStatus;
  remarks: string;
};

function revenueDraft(cfg: ConfigBundle | undefined, row: RevenueRow | null): RevenueDraft {
  return {
    line_item_id: row?.line_item_id ?? "",
    description: row?.description ?? "",
    revenue_type_id: row?.revenue_type_id ?? "",
    fy_id: row?.fy_id ?? currentFy(cfg)?.id ?? "",
    period_type: row?.period_type ?? "Month",
    period: row?.period ? String(row.period) : "",
    amount: row ? String(row.amount) : "",
    status: row?.status ?? "Projected",
    remarks: row?.remarks ?? "",
  };
}

function revenueErrors(d: RevenueDraft): Partial<Record<keyof RevenueDraft, string>> {
  const e: Partial<Record<keyof RevenueDraft, string>> = {};
  if (!d.description.trim()) e.description = "Describe the revenue.";
  if (!d.revenue_type_id) e.revenue_type_id = "Select the revenue type.";
  if (!d.fy_id) e.fy_id = "Select the year.";
  if (!d.period) e.period = d.period_type === "Quarter" ? "Select the quarter." : "Select the month.";
  if (d.amount.trim() === "" || Number(d.amount) < 0) e.amount = "Enter the value (0 or more).";
  return e;
}

function RevenueDialog({ si, lines, row, onClose }: { si: Opportunity; lines: LineItem[]; row: RevenueRow | null; onClose: () => void }) {
  const cfg = useConfig().data;
  const save = useSaveRevenue();
  const banner = usePageBanner();
  const [d, setD] = React.useState<RevenueDraft>(() => revenueDraft(cfg, row));
  const [invalid, setInvalid] = React.useState(false);
  const [confirmRemove, setConfirmRemove] = React.useState(false);
  const set = (p: Partial<RevenueDraft>) => setD((x) => ({ ...x, ...p }));
  const errors = invalid ? revenueErrors(d) : {};
  const fy = cfg?.financial_years.find((f) => f.id === d.fy_id);
  const periods = fy ? (d.period_type === "Quarter" ? fyQuarters(fy) : fyMonths(fy)) : [];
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
      line_item_id: d.line_item_id || null, description: d.description.trim(), revenue_type_id: d.revenue_type_id, fy_id: d.fy_id,
      period_type: d.period_type, period: Number(d.period), amount: Number(d.amount), status: d.status, remarks: d.remarks.trim() || null,
    };
    save.mutate({ id: si.id, rowId: row?.id, body }, done(row ? "Revenue row saved." : "Revenue added."));
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !save.isPending && onClose()}>
      <DialogContent className="max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{row ? "Edit revenue" : "Add revenue"}</DialogTitle>
          <DialogDescription>
            A projected revenue amount for a financial-year month or quarter. The total always stays the estimated value: the
            system generated row gives way or takes up the difference.
          </DialogDescription>
        </DialogHeader>
        {row && !row.fy_id ? (
          <p className="rounded-control border border-warning-border bg-warning-wash px-3 py-2 text-xs text-attention-fg">
            This row is dated {row.period_label}, outside the configured financial years. Pick a year and period to move it.
          </p>
        ) : null}
        <div className="grid grid-cols-1 gap-x-4 gap-y-4 sm:grid-cols-2">
          <Field label="Opportunity line" htmlFor="rv-line">
            <LinePicker id="rv-line" lines={lines} value={d.line_item_id} onChange={(v) => set({ line_item_id: v })} />
          </Field>
          <Field label="Revenue type" htmlFor="rv-type" required error={errors.revenue_type_id}>
            <NativeSelect id="rv-type" aria-invalid={errors.revenue_type_id ? true : undefined} value={d.revenue_type_id} onChange={(e) => set({ revenue_type_id: e.target.value })}>
              <option value="">Select…</option>
              {types.map((t) => (
                <option key={t.id} value={t.id}>{t.label}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Revenue description" htmlFor="rv-desc" required error={errors.description} className="sm:col-span-2">
            <Input id="rv-desc" aria-invalid={errors.description ? true : undefined} className="h-10" maxLength={300} value={d.description} placeholder="e.g. Implementation milestone 1" onChange={(e) => set({ description: e.target.value })} />
          </Field>
          <Field label="Year" htmlFor="rv-fy" required error={errors.fy_id}>
            <NativeSelect id="rv-fy" aria-invalid={errors.fy_id ? true : undefined} value={d.fy_id} onChange={(e) => set({ fy_id: e.target.value, period: "" })}>
              <option value="">Select…</option>
              {(cfg?.financial_years ?? []).filter((f) => f.is_active || f.id === d.fy_id).map((f) => (
                <option key={f.id} value={f.id}>{f.label}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Quarter or month" required error={errors.period}>
            <div className="flex flex-col gap-2">
              <ChoiceChips
                ariaLabel="Period type"
                options={[{ value: "Month", label: "Month" }, { value: "Quarter", label: "Quarter" }]}
                value={d.period_type}
                onChange={(v) => v && set({ period_type: v as RevenuePeriod, period: "" })}
              />
              <NativeSelect aria-label={d.period_type === "Quarter" ? "Quarter" : "Month"} aria-invalid={errors.period ? true : undefined} value={d.period} disabled={!fy} onChange={(e) => set({ period: e.target.value })}>
                <option value="">{fy ? "Select…" : "Select the year first"}</option>
                {periods.map((p, i) => (
                  <option key={p.key} value={String(i + 1)}>{p.label}</option>
                ))}
              </NativeSelect>
            </div>
          </Field>
          <Field label="Value" htmlFor="rv-amount" required error={errors.amount} hint={si.currency}>
            <Input id="rv-amount" aria-invalid={errors.amount ? true : undefined} className="h-10" type="number" min={0} value={d.amount} onChange={(e) => set({ amount: e.target.value })} />
          </Field>
          <Field label="Status" htmlFor="rv-status" required>
            <NativeSelect id="rv-status" value={d.status} onChange={(e) => set({ status: e.target.value as RevenueStatus })}>
              {REVENUE_STATUSES.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Remarks" htmlFor="rv-remarks" className="sm:col-span-2">
            <Input id="rv-remarks" className="h-10" maxLength={1000} value={d.remarks} onChange={(e) => set({ remarks: e.target.value })} />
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
            message={`${row.description || "The row"} (${[row.period_label, row.fy_label].filter(Boolean).join(" ")}) is removed from the projection.`}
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
            <LinePicker id="sa-line" lines={lines} value={d.line_item_id} onChange={(v) => set({ line_item_id: v })} />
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
