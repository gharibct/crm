"use client";

import * as React from "react";
import Link from "next/link";
import { Lock } from "lucide-react";

import { AttachmentsPanel } from "@/components/attachments/attachments-panel";
import { AccountCombo } from "@/components/forms/account-combo";
import { ChoiceChips } from "@/components/forms/choice-chips";
import { ButtonSpinner, Field } from "@/components/forms/form-primitives";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { Section } from "@/components/forms/form-section";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import {
  duplicatesOf, useAccountDuplicates, useCreateAccount, useUpdateAccount, type Account, type AccountPayload, type Duplicate,
} from "@/lib/api/accounts";
import { ASSIGNING_ROLES } from "@/lib/api/auth";
import { ApiError } from "@/lib/api/client";
import { lookupsOf, useConfig } from "@/lib/api/config";
import { byCode, useSalesStructure } from "@/lib/api/sales-structure";
import { roleList } from "@/lib/role-labels";
import { usePageBanner } from "@/stores/page-banner";
import { useRole, useSession } from "@/stores/session";
import { DuplicateNotice } from "./duplicate-notice";

// Account add / edit drawer (design-ideas/customers/AccountForm.dc.html, REVIEW.md items 13-17).
// Sections: Organisation, Location, Contact details, Ownership, and the assigning roles' fields
// (read-only for everyone else, review A5). Region defaults (A4) are not approved, so currency and
// phone are never filled in from the region.

const SELLERS = ["SALESPERSON", "SALES_MANAGER", "SALES_HEAD"] as const;

export function AccountFormDrawer({ open, account, onClose, onSaved }: { open: boolean; account: Account | null; onClose: () => void; onSaved?: (a: Account) => void }) {
  return (
    <Sheet open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetContent className="lg:w-[48%]">{open ? <AccountForm key={account?.id ?? "new"} account={account} onClose={onClose} onSaved={onSaved} /> : null}</SheetContent>
    </Sheet>
  );
}

/** Review item 13: similar accounts found while typing, before the user gets as far as saving. */
function TypingDuplicates({ duplicates }: { duplicates: Duplicate[] }) {
  if (!duplicates.length) return null;
  return (
    <div role="status" className="col-span-2 rounded-lg border border-warning-border bg-warning-wash px-3 py-2.5 text-[13px] text-attention-fg">
      <b>Similar account already exists.</b> Open it instead of creating a duplicate:
      <ul className="mt-1 flex flex-col gap-0.5">
        {duplicates.map((d) => (
          <li key={d.id}>
            <Link href={`/accounts/${d.id}`} target="_blank" className="font-semibold text-link hover:underline">{d.name}</Link>
            <span className="text-ink-muted"> · {d.code} · {[d.status === "Approved" ? "" : d.status, d.detail].filter(Boolean).join(" · ")}</span>
          </li>
        ))}
      </ul>
    </div>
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
  const assigners = roleList(ASSIGNING_ROLES);
  // Set when the server refuses to create (409 POSSIBLE_DUPLICATE, which also matches website / phone).
  const [conflicts, setConflicts] = React.useState<Duplicate[]>([]);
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
  const types = lookupsOf(cfg, "ACCOUNT_TYPE", true).filter((l) => l.is_active || l.id === d.account_type_id);

  // Server-side search on the debounced name; on edit only once the name changes (never the account itself).
  const debouncedName = useDebouncedValue(d.name, 300);
  const renamed = !account || debouncedName.trim() !== account.name;
  const typing = useAccountDuplicates(renamed ? debouncedName : "", account?.id);
  const similar = renamed && debouncedName.trim().length >= 3 ? (typing.data ?? []) : [];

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
        setConflicts(duplicatesOf(err.detail));
        banner.showWarning("Potential duplicate accounts found. Review them, then save again to create anyway.");
        return;
      }
      banner.showError(err instanceof ApiError ? err.message : "Could not save the account.");
    };
    const done = (a: Account, msg: string) => { banner.showSuccess(msg); onSaved?.(a); onClose(); };
    if (account) update.mutate({ id: account.id, ...payload }, { onSuccess: (a) => done(a, `${a.name} updated.`), onError });
    else create.mutate({ ...payload, ignore_duplicates: conflicts.length > 0 }, { onSuccess: (a) => done(a, `${a.name} created as Fresh; a ${assigners} approves it.`), onError });
  };

  const footHint = account ? "Owner changes are kept in the history" : similar.length ? "Check the similar account first" : "Only the name is required";

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <SheetHeader>
        <SheetTitle>{account ? `Edit ${account.name}` : "New account"}</SheetTitle>
        <SheetDescription>
          {account
            ? `${account.code} · ${account.account_status} ${account.lifecycle_status.toLowerCase()}`
            : `Starts as Fresh. A ${assigners} approves it before it can be used in initiatives, activities or orders.`}
        </SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-6 overflow-y-auto px-6 py-4">
        <DuplicateNotice duplicates={conflicts} hrefBase="/accounts" />

        <Section title="Organisation">
          <Field label="Account Name" htmlFor="acc-name" required hint="Legal or trading name, as the customer writes it" className="col-span-2">
            <Input
              id="acc-name"
              className="h-11"
              placeholder="e.g. Gulf National Bank"
              value={d.name}
              onChange={(e) => { set({ name: e.target.value }); setConflicts([]); }}
            />
          </Field>
          <TypingDuplicates duplicates={similar} />
          <Field label="Account Type" className="col-span-2">
            <ChoiceChips
              ariaLabel="Account type"
              options={types.map((t) => ({ value: t.id, label: t.label }))}
              value={d.account_type_id || null}
              onChange={(v) => set({ account_type_id: v ?? "" })}
              allowEmpty
            />
          </Field>
          <Field label="Industry / Vertical" htmlFor="acc-vertical">
            <NativeSelect id="acc-vertical" value={d.vertical_value_id} onChange={(e) => set({ vertical_value_id: e.target.value })}>
              <option value="">Not set</option>
              {(vertical?.values ?? []).filter((v) => v.is_active || v.id === d.vertical_value_id).map((v) => (
                <option key={v.id} value={v.id}>{v.name}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Parent Account" hint="For group companies">
            <AccountCombo value={d.parent_account_id} onChange={(id) => set({ parent_account_id: id })} selectableOnly={false} initialLabel={account?.parent_account_name || undefined} />
          </Field>
        </Section>

        <Section title="Location">
          <Field label="Geography" htmlFor="acc-geo">
            <NativeSelect id="acc-geo" value={d.geography_id} onChange={(e) => set({ geography_id: e.target.value, region_id: "" })}>
              <option value="">Not set</option>
              {(structure?.geographies ?? []).filter((g) => g.is_active || g.id === d.geography_id).map((g) => (
                <option key={g.id} value={g.id}>{g.name}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Region" htmlFor="acc-region" hint={d.geography_id ? undefined : "Regions follow the geography"}>
            <NativeSelect id="acc-region" value={d.region_id} disabled={!d.geography_id} onChange={(e) => set({ region_id: e.target.value })}>
              <option value="">{d.geography_id ? "Not set" : "Choose a geography first"}</option>
              {regions.map((r) => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="HQ city" htmlFor="acc-hq">
            <Input id="acc-hq" className="h-11" placeholder="e.g. Riyadh" value={d.hq} onChange={(e) => set({ hq: e.target.value })} />
          </Field>
          <Field label="Account Currency" htmlFor="acc-cur" hint="Default for transactions; each can use another">
            <NativeSelect id="acc-cur" value={d.currency} onChange={(e) => set({ currency: e.target.value })}>
              {(cfg?.currencies ?? []).filter((c) => c.is_active || c.code === d.currency).map((c) => (
                <option key={c.code} value={c.code}>{c.code}</option>
              ))}
            </NativeSelect>
          </Field>
        </Section>

        <Section title="Contact details">
          <Field label="Phone" htmlFor="acc-phone" hint="Include the country code, e.g. +966">
            <Input id="acc-phone" type="tel" className="h-11" value={d.phone} onChange={(e) => set({ phone: e.target.value })} />
          </Field>
          <Field label="Website" htmlFor="acc-web">
            <Input id="acc-web" type="url" className="h-11" placeholder="https://" value={d.website} onChange={(e) => set({ website: e.target.value })} />
          </Field>
          <Field label="Billing Address" htmlFor="acc-bill" className="col-span-2">
            <Textarea id="acc-bill" value={d.billing_address} onChange={(e) => set({ billing_address: e.target.value })} />
          </Field>
        </Section>

        <Section title="Ownership">
          <Field
            label="Account Owner"
            className="col-span-2"
            hint={privileged ? "Searches people. Ownership changes are kept in the history." : `Only a ${assigners} transfers ownership.`}
          >
            <ResourcePicker value={d.owner_id} onChange={(id) => set({ owner_id: id })} roleCodes={SELLERS} disabled={!privileged} initialLabel={account?.owner_name} />
          </Field>
        </Section>

        <Section
          title={<><Lock className="size-3.5 text-ink-muted" aria-hidden /> Set by {assigners}</>}
          note={privileged ? undefined : `Read-only: only a ${assigners} can change these.`}
        >
          <Field label="Strategic Account">
            <label className="flex h-11 items-center gap-2 text-sm">
              <Checkbox checked={d.is_strategic} disabled={!privileged} onCheckedChange={(v) => set({ is_strategic: v === true })} />
              <span>Strategic <span className="text-xs text-ink-muted">· shown with a Strategic label everywhere</span></span>
            </label>
          </Field>
          <Field label="Customer since (legacy)" htmlFor="acc-verified" hint="For customers from older systems. Makes the account a Customer.">
            <Input id="acc-verified" type="date" className="h-11" disabled={!privileged} value={d.verified_customer_since} onChange={(e) => set({ verified_customer_since: e.target.value })} />
          </Field>
        </Section>

        <Field label="Description / Remarks" htmlFor="acc-desc">
          <Textarea id="acc-desc" value={d.description} onChange={(e) => set({ description: e.target.value })} />
        </Field>
        <div className="border-t border-line-soft pt-4">
          {account ? <AttachmentsPanel entityType="account" entityId={account.id} /> : <p className="text-xs text-ink-muted">Documents can be attached after the account is saved.</p>}
        </div>
      </div>
      <SheetFooter>
        <span className="mr-auto text-xs text-ink-muted">{footHint}</span>
        <Button type="button" variant="outline" onClick={onClose} disabled={pending}>Cancel</Button>
        <Button type="submit" disabled={pending || !d.name.trim()}>
          {pending ? <ButtonSpinner /> : null}
          {account ? "Save changes" : conflicts.length ? "Create anyway" : "Create account"}
        </Button>
      </SheetFooter>
    </form>
  );
}
