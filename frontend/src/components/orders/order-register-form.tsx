"use client";

import * as React from "react";

import { AccountCombo } from "@/components/forms/account-combo";
import { ButtonSpinner, Field, Segmented } from "@/components/forms/form-primitives";
import { Section } from "@/components/forms/form-section";
import { OpportunityCombo } from "@/components/forms/opportunity-combo";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { ApiError } from "@/lib/api/client";
import { todayIso, useConfig } from "@/lib/api/config";
import { useCreateOrder, type OrderStatus, type OrderType } from "@/lib/api/orders";
import { usePageBanner } from "@/stores/page-banner";
import { useCan } from "@/stores/session";
import type { OrderPreset } from "./order-form-drawer";

// Registers a new order. From the register's header it is always a Historical order (decision
// 2026-11-04, review item 32); a Current order is registered from its Closed Won opportunity or
// account, where `preset` carries the opportunity.

export function OrderRegisterForm({ preset, onClose }: { preset?: OrderPreset; onClose: () => void }) {
  const cfg = useConfig().data;
  const banner = usePageBanner();
  const create = useCreateOrder();
  const canHistorical = useCan("order.view_all");
  const fixedType = preset?.order_type;
  const [type, setType] = React.useState<OrderType>(fixedType ?? "Current");
  const [d, setD] = React.useState({
    opportunity_id: preset?.opportunity_id ?? null,
    account_id: preset?.account_id ?? null,
    customer_reference: "",
    order_date: "",
    order_value: "",
    currency: "",
    expected_completion_date: "",
    salesperson_id: null as string | null,
    remarks: "",
    status: "Completed" as OrderStatus,
  });
  const set = (patch: Partial<typeof d>) => setD((x) => ({ ...x, ...patch }));
  const historical = type === "Historical";
  const futureDate = !!d.order_date && d.order_date > todayIso();

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!historical && !d.opportunity_id) return banner.showError("Select the Closed Won Opportunity.");
    if (historical && !d.account_id) return banner.showError("Historical orders need an account.");
    if (d.order_value === "" || Number(d.order_value) < 0) return banner.showError("Enter the order value.");
    if (futureDate) return banner.showError("The order date can't be in the future.");
    create.mutate(
      {
        order_type: type, opportunity_id: d.opportunity_id, account_id: historical ? d.account_id : null,
        customer_reference: d.customer_reference || null, order_date: d.order_date || null, order_value: Number(d.order_value),
        currency: d.currency || null, expected_completion_date: d.expected_completion_date || null, salesperson_id: d.salesperson_id,
        remarks: d.remarks || null, status: historical ? d.status : "Draft",
      },
      {
        onSuccess: (o) => { banner.showSuccess(`${o.code} registered.`); onClose(); },
        onError: (err) => banner.showError(err instanceof ApiError ? err.message : "Could not register the order."),
      }
    );
  };

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <SheetHeader>
        <SheetTitle>{fixedType === "Historical" ? "Register historical order" : "Register customer order"}</SheetTitle>
        <SheetDescription>
          {historical ? "Past business from before CRMpulse. It counts in customer value once Open or Completed." : "A new order hangs off a Closed Won opportunity and starts as a Draft until the PO is confirmed."}
        </SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-6 overflow-y-auto px-6 py-4">
        <Section title="Order type">
          {!fixedType ? (
            <Field label="Type" className="col-span-2">
              <Segmented<OrderType>
                options={[{ value: "Current", label: "Current (Closed Won)" }, ...(canHistorical ? [{ value: "Historical" as const, label: "Historical" }] : [])]}
                value={type}
                onChange={setType}
                disabled={!!preset?.opportunity_id}
              />
            </Field>
          ) : null}
          {!historical ? (
            <Field label="Closed Won Opportunity" required className="col-span-2">
              <OpportunityCombo value={d.opportunity_id} onChange={(id) => set({ opportunity_id: id })} state="won" disabled={!!preset?.opportunity_id} initialLabel={preset?.opportunity_label} />
            </Field>
          ) : (
            <>
              <Field label="Account" required>
                <AccountCombo value={d.account_id} onChange={(id) => set({ account_id: id })} selectableOnly={false} disabled={!!preset?.account_id} initialLabel={preset?.account_name} />
              </Field>
              <Field label="Status" htmlFor="ord-hist-status">
                <NativeSelect id="ord-hist-status" value={d.status} onChange={(e) => set({ status: e.target.value as OrderStatus })}>
                  <option value="Completed">Completed</option>
                  <option value="Open">Open</option>
                  <option value="Draft">Draft</option>
                </NativeSelect>
              </Field>
              <Field label="Linked Opportunity (optional)" className="col-span-2">
                <OpportunityCombo value={d.opportunity_id} onChange={(id) => set({ opportunity_id: id })} accountId={d.account_id} />
              </Field>
            </>
          )}
        </Section>

        <Section title="Customer PO / contract" note="The order value is the actual PO value; it never changes the opportunity's booking value.">
          <Field label="Customer PO / Contract Reference" htmlFor="ord-ref">
            <Input id="ord-ref" className="h-11" value={d.customer_reference} onChange={(e) => set({ customer_reference: e.target.value })} />
          </Field>
          <Field label="Order date" htmlFor="ord-date" error={futureDate ? "This date is in the future. Check it against the PO." : undefined} hint="Date on the PO. Can't be in the future.">
            <Input id="ord-date" type="date" className="h-11" value={d.order_date} onChange={(e) => set({ order_date: e.target.value })} />
          </Field>
          <div className="grid grid-cols-3 gap-2">
            <Field label="Order value" htmlFor="ord-value" required className="col-span-2">
              <Input id="ord-value" type="number" min={0} className="h-11" value={d.order_value} onChange={(e) => set({ order_value: e.target.value })} />
            </Field>
            <Field label="Currency" htmlFor="ord-cur">
              <NativeSelect id="ord-cur" value={d.currency} onChange={(e) => set({ currency: e.target.value })}>
                <option value="">{historical ? "USD" : "From opportunity"}</option>
                {(cfg?.currencies ?? []).filter((c) => c.is_active).map((c) => (
                  <option key={c.code} value={c.code}>{c.code}</option>
                ))}
              </NativeSelect>
            </Field>
          </div>
          <Field label="Expected completion date" htmlFor="ord-exp">
            <Input id="ord-exp" type="date" className="h-11" value={d.expected_completion_date} onChange={(e) => set({ expected_completion_date: e.target.value })} />
          </Field>
          <Field label="Responsible salesperson" hint={!historical ? "Defaults to the opportunity owner." : undefined}>
            <ResourcePicker value={d.salesperson_id} onChange={(id) => set({ salesperson_id: id })} />
          </Field>
          <Field label="Description / remarks" htmlFor="ord-remarks" className="col-span-2">
            <Textarea id="ord-remarks" value={d.remarks} onChange={(e) => set({ remarks: e.target.value })} />
          </Field>
        </Section>
      </div>
      <SheetFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={create.isPending}>Cancel</Button>
        <Button type="submit" disabled={create.isPending}>
          {create.isPending ? <ButtonSpinner /> : null}
          Register order
        </Button>
      </SheetFooter>
    </form>
  );
}
