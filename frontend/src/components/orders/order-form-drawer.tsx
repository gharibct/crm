"use client";

import * as React from "react";
import Link from "next/link";

import { AttachmentsPanel } from "@/components/attachments/attachments-panel";
import { AccountCombo } from "@/components/forms/account-combo";
import { ButtonSpinner, Field, Segmented } from "@/components/forms/form-primitives";
import { InitiativeCombo } from "@/components/forms/initiative-combo";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { StatusBadge } from "@/components/forms/status-badge";
import { Section } from "@/components/initiatives/initiative-form-drawer";
import { HistoryPanel } from "@/components/shared/history-panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { ApiError } from "@/lib/api/client";
import { todayIso, useConfig } from "@/lib/api/config";
import { useCreateOrder, useOrderStatus, useUpdateOrder, type Order, type OrderStatus, type OrderType } from "@/lib/api/orders";
import { formatMoney } from "@/lib/money";
import { usePageBanner } from "@/stores/page-banner";
import { useRole } from "@/stores/session";

export type OrderPreset = { initiative_id?: string; initiative_label?: string; account_id?: string; account_name?: string };

// Roles that may register Historical orders (mirrors ORDER_OVERSIGHT_ROLES in api/deps.py).
const HISTORICAL_ROLES = ["ADMIN", "SALES_HEAD", "FINANCE"];

export function OrderFormDrawer({ open, order, preset, onClose }: { open: boolean; order: Order | null; preset?: OrderPreset; onClose: () => void }) {
  return (
    <Sheet open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetContent className="lg:w-[44%]">{open ? <OrderForm key={order?.id ?? "new"} order={order} preset={preset} onClose={onClose} /> : null}</SheetContent>
    </Sheet>
  );
}

function OrderForm({ order, preset, onClose }: { order: Order | null; preset?: OrderPreset; onClose: () => void }) {
  const cfg = useConfig().data;
  const role = useRole();
  const banner = usePageBanner();
  const create = useCreateOrder();
  const update = useUpdateOrder();
  const changeStatus = useOrderStatus();
  const canHistorical = !!role && HISTORICAL_ROLES.includes(role);
  const [type, setType] = React.useState<OrderType>(order?.order_type ?? "Current");
  const [d, setD] = React.useState({
    initiative_id: order?.initiative_id ?? preset?.initiative_id ?? null,
    account_id: order?.account_id ?? preset?.account_id ?? null,
    customer_reference: order?.customer_reference ?? "",
    order_date: order?.order_date ?? "",
    order_value: order ? String(order.order_value) : "",
    currency: order?.currency ?? "",
    expected_completion_date: order?.expected_completion_date ?? "",
    salesperson_id: order?.salesperson_id ?? null,
    remarks: order?.remarks ?? "",
    status: "Completed" as OrderStatus,
  });
  const [cancelReason, setCancelReason] = React.useState("");
  const set = (patch: Partial<typeof d>) => setD((x) => ({ ...x, ...patch }));
  const final = !!order && (order.status === "Completed" || order.status === "Cancelled");
  const readOnly = !!order && !order.can_edit;
  const pending = create.isPending || update.isPending || changeStatus.isPending;
  const onError = (err: Error) => banner.showError(err instanceof ApiError ? err.message : "Could not save the order.");

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!order && type === "Current" && !d.initiative_id) return banner.showError("Select the Closed Won Sales Initiative.");
    if (!order && type === "Historical" && !d.account_id) return banner.showError("Historical orders need an account.");
    if (d.order_value === "" || Number(d.order_value) < 0) return banner.showError("Enter the order value.");
    const body = {
      customer_reference: d.customer_reference || null, order_date: d.order_date || null, order_value: Number(d.order_value),
      currency: d.currency || null, expected_completion_date: d.expected_completion_date || null, salesperson_id: d.salesperson_id,
      remarks: d.remarks || null,
    };
    if (order) {
      update.mutate({ id: order.id, ...(final ? { remarks: d.remarks || null } : body) }, { onSuccess: () => { banner.showSuccess(`${order.code} saved.`); onClose(); }, onError });
    } else {
      create.mutate(
        { ...body, order_type: type, initiative_id: d.initiative_id, account_id: type === "Historical" ? d.account_id : null, status: type === "Historical" ? d.status : "Draft" },
        { onSuccess: (o) => { banner.showSuccess(`${o.code} registered.`); onClose(); }, onError }
      );
    }
  };

  const move = (status: OrderStatus) =>
    order &&
    changeStatus.mutate(
      { id: order.id, status, cancellation_reason: cancelReason || null, completion_date: status === "Completed" ? todayIso() : null },
      { onSuccess: () => { banner.showSuccess(`${order.code} is now ${status}.`); onClose(); }, onError }
    );

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <SheetHeader>
        <SheetTitle>{order ? `Order ${order.code}` : "Register customer order"}</SheetTitle>
        <SheetDescription>
          {order ? (
            <span className="flex items-center gap-2">
              <StatusBadge value={order.status} /> <StatusBadge value={order.order_type} /> {order.account_name}
            </span>
          ) : (
            "New business orders hang off a Closed Won initiative; historical orders record past business."
          )}
        </SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-6 overflow-y-auto px-6 py-4">
        {!order ? (
          <Section title="Order type">
            <Field label="Type" className="col-span-2">
              <Segmented<OrderType>
                options={[{ value: "Current", label: "Current (Closed Won)" }, ...(canHistorical ? [{ value: "Historical" as const, label: "Historical" }] : [])]}
                value={type}
                onChange={setType}
                disabled={!!preset?.initiative_id}
              />
            </Field>
            {type === "Current" ? (
              <Field label="Closed Won Sales Initiative" required className="col-span-2">
                <InitiativeCombo value={d.initiative_id} onChange={(id) => set({ initiative_id: id })} state="won" disabled={!!preset?.initiative_id} initialLabel={preset?.initiative_label} />
              </Field>
            ) : (
              <>
                <Field label="Account" required>
                  <AccountCombo value={d.account_id} onChange={(id) => set({ account_id: id })} selectableOnly={false} />
                </Field>
                <Field label="Status" htmlFor="ord-hist-status">
                  <NativeSelect id="ord-hist-status" value={d.status} onChange={(e) => set({ status: e.target.value as OrderStatus })}>
                    <option value="Completed">Completed</option>
                    <option value="Open">Open</option>
                    <option value="Draft">Draft</option>
                  </NativeSelect>
                </Field>
                <Field label="Linked Sales Initiative (optional)" className="col-span-2">
                  <InitiativeCombo value={d.initiative_id} onChange={(id) => set({ initiative_id: id })} accountId={d.account_id} />
                </Field>
              </>
            )}
          </Section>
        ) : order.initiative_code ? (
          <p className="text-sm text-slate-600">
            Originating initiative: <Link className="font-semibold hover:underline" href={`/initiatives/${order.initiative_id}`}>{order.initiative_code} · {order.initiative_name}</Link>
          </p>
        ) : null}

        <Section title="Customer PO / contract" note="The order value is the actual PO value; it never changes the initiative's booking value.">
          <Field label="Customer PO / Contract Reference" htmlFor="ord-ref">
            <Input id="ord-ref" className="h-11" value={d.customer_reference} disabled={final || readOnly} onChange={(e) => set({ customer_reference: e.target.value })} />
          </Field>
          <Field label="Order date" htmlFor="ord-date">
            <Input id="ord-date" type="date" className="h-11" value={d.order_date} disabled={final || readOnly} onChange={(e) => set({ order_date: e.target.value })} />
          </Field>
          <div className="grid grid-cols-3 gap-2">
            <Field label="Order value" htmlFor="ord-value" required className="col-span-2">
              <Input id="ord-value" type="number" min={0} className="h-11" value={d.order_value} disabled={final || readOnly} onChange={(e) => set({ order_value: e.target.value })} />
            </Field>
            <Field label="Currency" htmlFor="ord-cur">
              <NativeSelect id="ord-cur" value={d.currency} disabled={final || readOnly} onChange={(e) => set({ currency: e.target.value })}>
                <option value="">{order ? order.currency : "From initiative"}</option>
                {(cfg?.currencies ?? []).filter((c) => c.is_active).map((c) => (
                  <option key={c.code} value={c.code}>{c.code}</option>
                ))}
              </NativeSelect>
            </Field>
          </div>
          <Field label="Expected completion date" htmlFor="ord-exp">
            <Input id="ord-exp" type="date" className="h-11" value={d.expected_completion_date} disabled={final || readOnly} onChange={(e) => set({ expected_completion_date: e.target.value })} />
          </Field>
          <Field label="Responsible salesperson" hint={!order && type === "Current" ? "Defaults to the initiative owner." : undefined}>
            <ResourcePicker value={d.salesperson_id} onChange={(id) => set({ salesperson_id: id })} disabled={final || readOnly} initialLabel={order?.salesperson_name} />
          </Field>
          {order?.actual_completion_date ? <p className="text-sm text-slate-600">Completed on {order.actual_completion_date}</p> : null}
          <Field label="Description / remarks" htmlFor="ord-remarks" className="col-span-2">
            <Textarea id="ord-remarks" value={d.remarks} disabled={readOnly} onChange={(e) => set({ remarks: e.target.value })} />
          </Field>
        </Section>

        {order && !final && order.can_edit ? (
          <Section title="Status" note="Draft → Open (confirm with PO details) → Completed; Draft or Open may be cancelled.">
            {order.status === "Open" ? (
              <Field label="Cancellation reason" htmlFor="ord-cancel" hint="Mandatory to cancel an Open order." className="col-span-2">
                <Input id="ord-cancel" className="h-11" value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} />
              </Field>
            ) : null}
            <div className="col-span-2 flex flex-wrap gap-2">
              {order.status === "Draft" ? <Button type="button" onClick={() => move("Open")} disabled={pending}>Confirm order (Open)</Button> : null}
              {order.status === "Open" ? <Button type="button" onClick={() => move("Completed")} disabled={pending}>Mark completed</Button> : null}
              <Button type="button" variant="outline" onClick={() => move("Cancelled")} disabled={pending || (order.status === "Open" && !cancelReason.trim())}>
                Cancel order
              </Button>
            </div>
          </Section>
        ) : null}
        {order?.cancellation_reason ? <p className="text-sm text-slate-600">Cancellation reason: {order.cancellation_reason}</p> : null}

        {order ? (
          <div className="space-y-4 border-t border-slate-100 pt-4">
            <p className="text-xs text-slate-500">Value in USD: {formatMoney(order.order_value_usd)}</p>
            <AttachmentsPanel entityType="order" entityId={order.id} readOnly={readOnly} />
            <div>
              <h3 className="mb-2 text-sm font-bold text-slate-900">History</h3>
              <HistoryPanel entityType="order" entityId={order.id} />
            </div>
          </div>
        ) : null}
      </div>
      <SheetFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={pending}>Close</Button>
        {!readOnly ? (
          <Button type="submit" disabled={pending}>
            {pending ? <ButtonSpinner /> : null}
            {order ? "Save" : "Register order"}
          </Button>
        ) : null}
      </SheetFooter>
    </form>
  );
}
