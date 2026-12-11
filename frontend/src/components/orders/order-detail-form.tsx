"use client";

import * as React from "react";
import Link from "next/link";

import { AttachmentsPanel } from "@/components/attachments/attachments-panel";
import { ConfirmationDialog } from "@/components/forms/confirmation-dialog";
import { ButtonSpinner, Field } from "@/components/forms/form-primitives";
import { Section } from "@/components/forms/form-section";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { StatusBadge } from "@/components/forms/status-badge";
import { HistoryPanel } from "@/components/shared/history-panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { ApiError } from "@/lib/api/client";
import { todayIso, useConfig } from "@/lib/api/config";
import { VARIANCE_REASONS, useOrderStatus, useOrders, useUpdateOrder, type Order } from "@/lib/api/orders";
import { atRate, formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";
import { OrderProgress } from "./order-progress";

// The drawer of an existing order (design-ideas/customers/OrderConfirm.dc.html, REVIEW item 35):
// progress Draft → Open → Completed, the won value against the order value, one main action
// (Confirm order while Draft, Mark completed while Open) that stays disabled until the PO, the
// order date and any variance reason are set, Save draft, and "Cancel order…" behind a confirmation.

const OTHER = "Other";
const reasonParts = (stored: string | null): { choice: string; text: string } => {
  if (!stored) return { choice: "", text: "" };
  return (VARIANCE_REASONS as readonly string[]).includes(stored) ? { choice: stored, text: "" } : { choice: OTHER, text: stored };
};

function Figure({ label, value, sub, tone }: { label: string; value: string; sub: string; tone?: string }) {
  return (
    <div className="min-w-0">
      <div className="text-xs text-ink-muted">{label}</div>
      <div className={cn("font-bold tabular-nums", tone)}>{value}</div>
      <div className="text-xs text-ink-muted tabular-nums">{sub}</div>
    </div>
  );
}

export function OrderDetailForm({ order, onClose }: { order: Order; onClose: () => void }) {
  const cfg = useConfig().data;
  const banner = usePageBanner();
  const update = useUpdateOrder();
  const changeStatus = useOrderStatus();
  const initial = reasonParts(order.variance_reason);
  const [d, setD] = React.useState({
    customer_reference: order.customer_reference ?? "",
    order_date: order.order_date ?? "",
    order_value: String(order.order_value),
    currency: order.currency,
    expected_completion_date: order.expected_completion_date ?? "",
    salesperson_id: order.salesperson_id,
    remarks: order.remarks ?? "",
    reason: initial.choice,
    reasonText: initial.text,
  });
  const [cancelling, setCancelling] = React.useState(false);
  const [cancelReason, setCancelReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const set = (patch: Partial<typeof d>) => setD((x) => ({ ...x, ...patch }));

  const final = order.status === "Completed" || order.status === "Cancelled";
  const readOnly = !order.can_edit;
  const locked = final || readOnly;

  // Variance: the API compares the TOTAL of the opportunity's non-cancelled current orders with the won
  // value (phased orders that add up need no reason), so the siblings are loaded to mirror that here.
  const tracked = order.won_value != null && order.order_type === "Current";
  const siblings = useOrders({ opportunity_id: order.opportunity_id ?? "" }, 0, 100, { enabled: tracked && !!order.opportunity_id });
  const rate = (code: string) => cfg?.currencies.find((c) => c.code === code)?.rate_to_usd;
  const value = Number(d.order_value) || 0;
  // The USD this order will hold: unchanged, what is saved; else at the order's rate (a new currency: today's).
  const unchanged = value === order.order_value && d.currency === order.currency;
  const mineUsd = unchanged ? order.order_value_usd : atRate(value, d.currency === order.currency ? order.exchange_rate : (rate(d.currency) ?? 1));
  // In the won currency: as entered, else from its USD at the opportunity's rate.
  const toWon = (amount: number, code: string, inUsd: number) =>
    code === order.won_currency ? amount : order.won_rate ? inUsd / order.won_rate : null;
  const mine = toWon(value, d.currency, mineUsd);
  const others = (siblings.data?.items ?? []).filter((o) => o.id !== order.id && o.order_type === "Current" && o.status !== "Cancelled");
  const othersTotal = others.reduce((sum, o) => sum + (toWon(o.order_value, o.currency, o.order_value_usd) ?? 0), 0);
  const total = mine == null ? null : mine + othersTotal;
  const gap = tracked && total != null ? total - (order.won_value ?? 0) : null;
  const needReason = gap != null && Math.abs(gap) >= 0.005 && order.status !== "Cancelled";
  const reason = (d.reason === OTHER ? d.reasonText : d.reason).trim();

  const futureDate = !!d.order_date && d.order_date > todayIso();
  const blockers = [
    !d.customer_reference.trim() && "add the PO reference",
    !d.order_date && "add the order date",
    futureDate && "the order date is in the future",
    (d.order_value === "" || value < 0) && "enter the order value",
    needReason && !reason && "choose why the value differs",
  ].filter(Boolean) as string[];

  const n = (v: string) => v.trim() || null;
  const body = () => ({
    customer_reference: n(d.customer_reference), order_date: d.order_date || null, order_value: value, currency: d.currency || null,
    expected_completion_date: d.expected_completion_date || null, salesperson_id: d.salesperson_id, remarks: n(d.remarks),
    ...(tracked ? { variance_reason: reason || null } : {}),
  });
  const save = () => update.mutateAsync({ id: order.id, ...(final ? { remarks: n(d.remarks) } : body()) });

  const act = async (run: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await run();
      banner.showSuccess(done);
      onClose();
    } catch (err) {
      banner.showError(err instanceof ApiError ? err.message : "Could not save the order.");
    } finally {
      setBusy(false);
    }
  };

  const confirm = () =>
    act(async () => {
      await save();
      await changeStatus.mutateAsync({ id: order.id, status: "Open", variance_reason: reason || null });
    }, `${order.code} confirmed. It now counts in customer value.`);
  const complete = () =>
    act(async () => {
      await save();
      await changeStatus.mutateAsync({ id: order.id, status: "Completed", completion_date: todayIso() });
    }, `${order.code} is now Completed.`);
  const cancel = () =>
    act(
      () => changeStatus.mutateAsync({ id: order.id, status: "Cancelled", cancellation_reason: cancelReason.trim() || null }),
      `${order.code} cancelled.`
    );

  const canSaveDraft = !busy && !locked && d.order_value !== "" && value >= 0 && !futureDate;
  const gapText =
    gap == null ? "—" : Math.abs(gap) < 0.005 ? "Same" : `${gap > 0 ? "+" : "−"}${(Math.abs(gap) / (order.won_value || 1) * 100).toFixed(1)}%`;

  return (
    <form onSubmit={(e) => e.preventDefault()} className="flex min-h-0 flex-1 flex-col">
      <SheetHeader>
        <SheetTitle className="flex items-center gap-2">
          <span className="font-mono">{order.code}</span>
          <StatusBadge value={order.status} />
          {order.order_type === "Historical" ? <StatusBadge value="Historical" /> : null}
        </SheetTitle>
        <SheetDescription>
          {order.account_name}
          {order.opportunity_code ? (
            <>
              {" · from "}
              <Link className="font-semibold text-link hover:underline" href={`/opportunities/${order.opportunity_id}`}>{order.opportunity_code} {order.opportunity_name}</Link>
            </>
          ) : null}
        </SheetDescription>
      </SheetHeader>
      <div className="border-b border-line-soft px-6 pb-3">
        <OrderProgress status={order.status} />
      </div>

      <div className="flex-1 space-y-6 overflow-y-auto px-6 py-4">
        {tracked ? (
          <div className="grid grid-cols-3 gap-2 rounded-lg border border-line bg-surface-subtle px-3.5 py-3 text-sm">
            <Figure label="Won value" value={formatMoney(order.won_value, order.won_currency)} sub="Booking value stays as won" />
            <Figure label="Order value" value={formatMoney(value, d.currency)} sub={d.currency === "USD" ? "USD" : formatMoney(mineUsd)} />
            <Figure
              label={others.length ? "All orders vs won" : "Difference"}
              value={gapText}
              sub={others.length ? `${others.length + 1} orders in total` : "Order against won value"}
              tone={needReason ? "text-attention-fg" : "text-success-strong"}
            />
          </div>
        ) : null}

        <Section title="Customer PO / contract" note="The order value is the actual PO value; it never changes the opportunity's booking value.">
          <Field label="PO / contract reference" htmlFor="ord-ref" hint="Needed to confirm">
            <Input id="ord-ref" className="h-11" value={d.customer_reference} disabled={locked} placeholder="e.g. OEC-PO-2026-118" onChange={(e) => set({ customer_reference: e.target.value })} />
          </Field>
          <Field
            label="Order date"
            htmlFor="ord-date"
            hint="Date on the PO"
            error={futureDate ? "This date is in the future. Check it against the PO." : undefined}
          >
            <Input id="ord-date" type="date" className="h-11" value={d.order_date} disabled={locked} onChange={(e) => set({ order_date: e.target.value })} />
          </Field>
          <div className="grid grid-cols-3 gap-2">
            <Field label="Order value" htmlFor="ord-value" required className="col-span-2">
              <Input id="ord-value" type="number" min={0} className="h-11" value={d.order_value} disabled={locked} onChange={(e) => set({ order_value: e.target.value })} />
            </Field>
            <Field label="Currency" htmlFor="ord-cur">
              <NativeSelect id="ord-cur" value={d.currency} disabled={locked} onChange={(e) => set({ currency: e.target.value })}>
                {(cfg?.currencies ?? []).filter((c) => c.is_active || c.code === d.currency).map((c) => (
                  <option key={c.code} value={c.code}>{c.code}</option>
                ))}
              </NativeSelect>
            </Field>
          </div>
          <Field label="Expected completion" htmlFor="ord-exp">
            <Input id="ord-exp" type="date" className="h-11" value={d.expected_completion_date} disabled={locked} onChange={(e) => set({ expected_completion_date: e.target.value })} />
          </Field>
          {needReason || (final && order.variance_reason) ? (
            <div className="col-span-2 space-y-2 rounded-lg border border-warning-border bg-warning-wash p-3">
              <Field label="Why is the PO value different from the won value?" htmlFor="ord-variance" required>
                <NativeSelect id="ord-variance" value={d.reason} disabled={locked} onChange={(e) => set({ reason: e.target.value })}>
                  <option value="">Choose a reason</option>
                  {VARIANCE_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
                  <option value={OTHER}>{OTHER}</option>
                </NativeSelect>
              </Field>
              {d.reason === OTHER ? (
                <Input aria-label="Other reason" className="h-11" placeholder="Say what changed" value={d.reasonText} disabled={locked} onChange={(e) => set({ reasonText: e.target.value })} />
              ) : null}
            </div>
          ) : null}
        </Section>

        <Section title="Delivery">
          <Field label="Responsible salesperson" className="col-span-2" hint="Defaults to the opportunity owner.">
            <ResourcePicker value={d.salesperson_id} onChange={(id) => set({ salesperson_id: id })} disabled={locked} initialLabel={order.salesperson_name} />
          </Field>
          <Field label="Remarks" htmlFor="ord-remarks" className="col-span-2">
            <Textarea id="ord-remarks" value={d.remarks} disabled={readOnly} onChange={(e) => set({ remarks: e.target.value })} />
          </Field>
        </Section>
        {order.actual_completion_date ? <p className="text-sm text-ink-body">Completed on {order.actual_completion_date}.</p> : null}
        {order.cancellation_reason ? <p className="text-sm text-ink-body">Cancellation reason: {order.cancellation_reason}</p> : null}

        <div className="space-y-4 border-t border-line-soft pt-4">
          <AttachmentsPanel entityType="order" entityId={order.id} readOnly={readOnly} />
          <p className="text-xs text-ink-muted">Attach the signed PO here after confirming.</p>
          <div>
            <h3 className="mb-2 text-sm font-bold text-ink">History</h3>
            <HistoryPanel entityType="order" entityId={order.id} />
          </div>
        </div>
      </div>

      <SheetFooter className="flex-wrap">
        {!final && !readOnly ? (
          <Button type="button" variant="ghost" className="text-danger hover:text-danger" disabled={busy} onClick={() => setCancelling(true)}>
            Cancel order…
          </Button>
        ) : null}
        <span className="min-w-36 flex-1 text-xs text-ink-muted">
          {readOnly
            ? "You can view this order but not change it."
            : order.status === "Draft"
              ? blockers.length ? `To confirm: ${blockers.join(", ")}` : "Ready to confirm"
              : order.status === "Open"
                ? blockers.length ? `To save: ${blockers.join(", ")}` : "Confirmed. Counts in customer value."
                : ""}
        </span>
        <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Close</Button>
        {!readOnly && (order.status === "Draft" || order.status === "Open") ? (
          <Button type="button" variant="outline" disabled={!canSaveDraft || (order.status === "Open" && blockers.length > 0)} onClick={() => act(save, `${order.code} saved.`)}>
            {order.status === "Draft" ? "Save draft" : "Save changes"}
          </Button>
        ) : null}
        {!readOnly && final ? (
          <Button type="button" variant="outline" disabled={busy} onClick={() => act(save, `${order.code} saved.`)}>Save remarks</Button>
        ) : null}
        {!readOnly && order.status === "Draft" ? (
          <Button type="button" disabled={busy || blockers.length > 0} onClick={confirm}>
            {busy ? <ButtonSpinner /> : null}
            Confirm order
          </Button>
        ) : null}
        {!readOnly && order.status === "Open" ? (
          <Button type="button" disabled={busy || blockers.length > 0} onClick={complete}>
            {busy ? <ButtonSpinner /> : null}
            Mark completed
          </Button>
        ) : null}
      </SheetFooter>

      <ConfirmationDialog
        open={cancelling}
        onOpenChange={setCancelling}
        title={`Cancel order ${order.code}?`}
        message={
          <>
            {order.status === "Open" ? "It leaves customer value. Say why it is being cancelled." : "The draft is closed and the PO is no longer expected."} A cancelled order can&apos;t be reopened.
            {order.status === "Open" ? (
              <span className="mt-3 block">
                <Input aria-label="Cancellation reason" className="h-11" placeholder="Cancellation reason" value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} />
              </span>
            ) : null}
          </>
        }
        confirmLabel="Cancel order"
        cancelLabel="Keep order"
        confirmDisabled={busy || (order.status === "Open" && !cancelReason.trim())}
        onConfirm={cancel}
      />
    </form>
  );
}
