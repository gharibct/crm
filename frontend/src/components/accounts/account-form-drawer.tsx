"use client";

import * as React from "react";

import { AttachmentsPanel } from "@/components/attachments/attachments-panel";
import { AccountCombo } from "@/components/forms/account-combo";
import { ButtonSpinner, Field } from "@/components/forms/form-primitives";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { Section } from "@/components/initiatives/initiative-form-drawer";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { duplicatesOf, useCreateAccount, useUpdateAccount, type Account, type AccountPayload, type Duplicate } from "@/lib/api/accounts";
import { ASSIGNING_ROLES } from "@/lib/api/auth";
import { ApiError } from "@/lib/api/client";
import { lookupsOf, useConfig } from "@/lib/api/config";
import { byCode, useSalesStructure } from "@/lib/api/sales-structure";
import { usePageBanner } from "@/stores/page-banner";
import { useRole, useSession } from "@/stores/session";
import { DuplicateNotice } from "./duplicate-notice";

const SELLERS = ["SALESPERSON", "SALES_MANAGER", "SALES_HEAD"] as const;

export function AccountFormDrawer({ open, account, onClose, onSaved }: { open: boolean; account: Account | null; onClose: () => void; onSaved?: (a: Account) => void }) {
  return (
    <Sheet open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetContent className="lg:w-[48%]">{open ? <AccountForm key={account?.id ?? "new"} account={account} onClose={onClose} onSaved={onSaved} /> : null}</SheetContent>
    </Sheet>
  );
}

function AccountForm({ account, onClose, onSaved }: { account: Account | null; onClose: () => void; onSaved?: (a: Account) => void }) {
  const cfg = useConfig().data;
  const structure = useSalesStructure().data;
  const role = useRole();
  const userId = useSession((s) => s.user?.id);
  const banner = usePageBanner();
  const create = useCreateAccount();
  const update = useUpdateAccount();
  const privileged = !!role && ASSIGNING_ROLES.includes(role);
  const [duplicates, setDuplicates] = React.useState<Duplicate[]>([]);
  const [d, setD] = React.useState({
    name: account?.name ?? "",
    owner_id: account?.owner_id ?? userId ?? null,
    account_type_id: account?.account_type_id ?? "",
    parent_account_id: account?.parent_account_id ?? null,
    hq: account?.hq ?? "",
    geography_id: account?.geography_id ?? "",
    region_id: account?.region_id ?? "",
    vertical_value_id: account?.vertical_value_id ?? "",
    phone: account?.phone ?? "",
    website: account?.website ?? "",
    currency: account?.currency ?? "USD",
    billing_address: account?.billing_address ?? "",
    description: account?.description ?? "",
    is_strategic: account?.is_strategic ?? false,
    verified_customer_since: account?.verified_customer_since ?? "",
  });
  const set = (patch: Partial<typeof d>) => setD((x) => ({ ...x, ...patch }));
  const pending = create.isPending || update.isPending;
  const vertical = byCode(structure, "VERTICAL");
  const regions = (structure?.regions ?? []).filter((r) => r.geography_id === d.geography_id && (r.is_active || r.id === d.region_id));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!d.name.trim()) return banner.showError("Account Name is required.");
    const n = (v: string) => v.trim() || null;
    const payload: AccountPayload = {
      name: d.name.trim(), owner_id: d.owner_id, account_type_id: n(d.account_type_id), parent_account_id: d.parent_account_id,
      hq: n(d.hq), geography_id: n(d.geography_id), region_id: n(d.region_id), vertical_value_id: n(d.vertical_value_id),
      phone: n(d.phone), website: n(d.website), currency: d.currency, billing_address: n(d.billing_address), description: n(d.description),
      ...(privileged ? { is_strategic: d.is_strategic, verified_customer_since: n(d.verified_customer_since) } : {}),
    };
    const onError = (err: Error) => {
      if (err instanceof ApiError && err.code === "POSSIBLE_DUPLICATE") {
        setDuplicates(duplicatesOf(err.detail));
        banner.showWarning("Potential duplicate accounts found. Review them, then save again to create anyway.");
        return;
      }
      banner.showError(err instanceof ApiError ? err.message : "Could not save the account.");
    };
    const done = (a: Account, msg: string) => { banner.showSuccess(msg); onSaved?.(a); onClose(); };
    if (account) update.mutate({ id: account.id, ...payload }, { onSuccess: (a) => done(a, `${a.name} updated.`), onError });
    else create.mutate({ ...payload, ignore_duplicates: duplicates.length > 0 }, { onSuccess: (a) => done(a, `${a.name} created as Fresh; an authorized user approves it.`), onError });
  };

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <SheetHeader>
        <SheetTitle>{account ? `Edit ${account.name}` : "New account"}</SheetTitle>
        <SheetDescription>{account ? account.code : "New accounts start Fresh and must be Approved before they are used in Sales Initiatives."}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-6 overflow-y-auto px-6 py-4">
        <DuplicateNotice duplicates={duplicates} hrefBase="/accounts" />
        <Section title="Organization">
          <Field label="Account Name" htmlFor="acc-name" required className="col-span-2">
            <Input id="acc-name" className="h-11" value={d.name} onChange={(e) => { set({ name: e.target.value }); setDuplicates([]); }} />
          </Field>
          <Field label="Account Owner" hint={privileged ? "Ownership transfers are kept in the history." : "Only managers transfer ownership."}>
            <ResourcePicker value={d.owner_id} onChange={(id) => set({ owner_id: id })} roleCodes={SELLERS} disabled={!privileged} initialLabel={account?.owner_name} />
          </Field>
          <Field label="Account Type" htmlFor="acc-type">
            <NativeSelect id="acc-type" value={d.account_type_id} onChange={(e) => set({ account_type_id: e.target.value })}>
              <option value="">Not set</option>
              {lookupsOf(cfg, "ACCOUNT_TYPE", true).filter((l) => l.is_active || l.id === d.account_type_id).map((l) => (
                <option key={l.id} value={l.id}>{l.label}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Parent Account">
            <AccountCombo value={d.parent_account_id} onChange={(id) => set({ parent_account_id: id })} selectableOnly={false} initialLabel={account?.parent_account_name || undefined} />
          </Field>
          <Field label="Industry / Vertical" htmlFor="acc-vertical">
            <NativeSelect id="acc-vertical" value={d.vertical_value_id} onChange={(e) => set({ vertical_value_id: e.target.value })}>
              <option value="">Not set</option>
              {(vertical?.values ?? []).filter((v) => v.is_active || v.id === d.vertical_value_id).map((v) => (
                <option key={v.id} value={v.id}>{v.name}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Geography" htmlFor="acc-geo">
            <NativeSelect id="acc-geo" value={d.geography_id} onChange={(e) => set({ geography_id: e.target.value, region_id: "" })}>
              <option value="">Not set</option>
              {(structure?.geographies ?? []).filter((g) => g.is_active || g.id === d.geography_id).map((g) => (
                <option key={g.id} value={g.id}>{g.name}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Region" htmlFor="acc-region">
            <NativeSelect id="acc-region" value={d.region_id} disabled={!d.geography_id} onChange={(e) => set({ region_id: e.target.value })}>
              <option value="">Not set</option>
              {regions.map((r) => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="HQ" htmlFor="acc-hq">
            <Input id="acc-hq" className="h-11" value={d.hq} onChange={(e) => set({ hq: e.target.value })} />
          </Field>
          <Field label="Account Currency" htmlFor="acc-cur" hint="Default for transactions; each may use another.">
            <NativeSelect id="acc-cur" value={d.currency} onChange={(e) => set({ currency: e.target.value })}>
              {(cfg?.currencies ?? []).filter((c) => c.is_active || c.code === d.currency).map((c) => (
                <option key={c.code} value={c.code}>{c.code}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Phone" htmlFor="acc-phone">
            <Input id="acc-phone" className="h-11" value={d.phone} onChange={(e) => set({ phone: e.target.value })} />
          </Field>
          <Field label="Website" htmlFor="acc-web">
            <Input id="acc-web" className="h-11" value={d.website} onChange={(e) => set({ website: e.target.value })} />
          </Field>
          <Field label="Billing Address" htmlFor="acc-bill" className="col-span-2">
            <Textarea id="acc-bill" value={d.billing_address} onChange={(e) => set({ billing_address: e.target.value })} />
          </Field>
          <Field label="Description / Remarks" htmlFor="acc-desc" className="col-span-2">
            <Textarea id="acc-desc" value={d.description} onChange={(e) => set({ description: e.target.value })} />
          </Field>
        </Section>
        <Section title="Maintained by authorized users" note={privileged ? undefined : "Sales Manager, Sales Head or Administrator."}>
          <Field label="Strategic Account">
            <label className="flex h-11 items-center gap-2 text-sm">
              <Checkbox checked={d.is_strategic} disabled={!privileged} onCheckedChange={(v) => set({ is_strategic: v === true })} /> Strategic
            </label>
          </Field>
          <Field label="Verified customer since" htmlFor="acc-verified" hint="For existing customers from legacy systems: makes the account a Customer.">
            <Input id="acc-verified" type="date" className="h-11" disabled={!privileged} value={d.verified_customer_since} onChange={(e) => set({ verified_customer_since: e.target.value })} />
          </Field>
        </Section>
        <div className="border-t border-slate-100 pt-4">
          {account ? <AttachmentsPanel entityType="account" entityId={account.id} /> : <p className="text-sm text-slate-500">Save the account first to attach documents.</p>}
        </div>
      </div>
      <SheetFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={pending}>Cancel</Button>
        <Button type="submit" disabled={pending}>
          {pending ? <ButtonSpinner /> : null}
          {account ? "Save changes" : duplicates.length ? "Create anyway" : "Create account"}
        </Button>
      </SheetFooter>
    </form>
  );
}
