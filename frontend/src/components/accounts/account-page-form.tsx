"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, ChevronLeft, Lock, Send } from "lucide-react";

import { AttachmentsPanel } from "@/components/attachments/attachments-panel";
import { AccountCombo } from "@/components/forms/account-combo";
import { ChoiceChips } from "@/components/forms/choice-chips";
import { ConfirmationDialog } from "@/components/forms/confirmation-dialog";
import { ButtonSpinner, Field } from "@/components/forms/form-primitives";
import { OwnerEffectiveDate } from "@/components/forms/owner-effective-date";
import { GatedButton } from "@/components/forms/gated-button";
import { useLeaveGuard } from "@/components/forms/leave-guard";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { InlineSectionForm } from "@/components/forms/section-edit";
import { StickyActionBar } from "@/components/forms/sticky-action-bar";
import { FormSection, RecordBackBar, TitlePill } from "@/components/opportunities/record-parts";
import { PageBanner } from "@/components/shell/page-banner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import {
  duplicatesOf, useAccountDuplicates, useCreateAccount, useSubmitAccount, useUpdateAccount, type Account, type AccountPayload, type Duplicate,
} from "@/lib/api/accounts";
import { ApiError } from "@/lib/api/client";
import { lookupsOf, type ConfigBundle } from "@/lib/api/config";
import { byCode, type SalesStructure } from "@/lib/api/sales-structure";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";
import { useCan, useSession } from "@/stores/session";
import { submitReasonFor } from "./account-approval-bar";
import { DuplicateNotice } from "./duplicate-notice";

// Full-page account form (user decision 2026-11-24, replaces the right drawer): New (/accounts/new) and Edit
// (/accounts/[id]/edit) share it, laid out like the Opportunity New page: numbered section cards on the left,
// a preview + checklist rail on the right, the save bar at the bottom. The assigning roles' fields stay read-only
// for everyone else (review A5); region defaults (A4) are not approved, so currency and phone are never filled in
// from the region.


type Draft = {
  name: string;
  owner_id: string | null;
  account_type_id: string;
  parent_account_id: string | null;
  hq: string;
  geography_id: string;
  region_id: string;
  vertical_value_id: string;
  phone: string;
  website: string;
  currency: string;
  billing_address: string;
  description: string;
  is_strategic: boolean;
};

// Labels for the save bar's "N unsaved changes" list.
const LABELS: Record<keyof Draft, string> = {
  name: "Account Name", owner_id: "Account Owner", account_type_id: "Account Type", parent_account_id: "Parent Account",
  hq: "HQ city", geography_id: "Geography", region_id: "Region", vertical_value_id: "Industry / Vertical", phone: "Phone",
  website: "Website", currency: "Account Currency", billing_address: "Billing Address", description: "Description / Remarks",
  is_strategic: "Strategic Account",
};

const fieldId = (key: string) => `acc-${key}`;

// Inline section editing on the account's Overview (user decision 2026-12-03): the same form, limited to one card's
// fields; Save closes the card instead of leaving the page. The duplicate check while typing and the approver-only
// locks work as on the Edit page.
export type AccountSection = "organisation" | "location" | "contact" | "ownership" | "strategic" | "notes";
export type AccountSectionMode = { key: AccountSection; title: string; onDone: () => void };

function initialDraft(account: Account | null, userId: string | null): Draft {
  return {
    name: account?.name ?? "",
    owner_id: account?.owner_id ?? userId,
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
  };
}

/** Review item 13: similar accounts found while typing, before the user gets as far as saving. */
function TypingDuplicates({ duplicates }: { duplicates: Duplicate[] }) {
  if (!duplicates.length) return null;
  return (
    <div role="status" className="rounded-lg border border-warning-border bg-warning-wash px-3 py-2.5 text-sm text-attention-fg">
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

const Grid = ({ children }: { children: React.ReactNode }) => <div className="grid grid-cols-1 gap-x-6 gap-y-[18px] sm:grid-cols-2">{children}</div>;

export function AccountPageForm({
  cfg,
  structure,
  account,
  section,
}: {
  cfg: ConfigBundle;
  structure: SalesStructure;
  account: Account | null;
  section?: AccountSectionMode; // inline: only this Overview card's fields
}) {
  const router = useRouter();
  const userId = useSession((s) => s.user?.id) ?? null;
  const banner = usePageBanner();
  const create = useCreateAccount();
  const update = useUpdateAccount();
  const privileged = useCan("account.approve");
  const canSubmit = useCan("account.edit");
  const sendForApproval = useSubmitAccount();
  const [confirmSend, setConfirmSend] = React.useState(false);
  const assigners = "account approver";

  const original = React.useMemo(() => initialDraft(account, userId), [account, userId]);
  const [d, setD] = React.useState<Draft>(original);
  const [nameError, setNameError] = React.useState<string | undefined>();
  const [ownerReason, setOwnerReason] = React.useState("");
  const [ownerReasonError, setOwnerReasonError] = React.useState<string | undefined>();
  const [ownerFrom, setOwnerFrom] = React.useState("");
  const [discarding, setDiscarding] = React.useState(false);
  // Set when the server refuses to create (409 POSSIBLE_DUPLICATE, which also matches website / phone).
  const [conflicts, setConflicts] = React.useState<Duplicate[]>([]);
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));

  const changes = (Object.keys(LABELS) as (keyof Draft)[]).filter((k) => d[k] !== original[k]);
  const dirty = changes.length > 0;
  const ownerChanged = !!account && d.owner_id !== account.owner_id;
  const pending = create.isPending || update.isPending;

  const vertical = byCode(structure, "VERTICAL");
  const geographies = structure.geographies.filter((g) => g.is_active || g.id === d.geography_id);
  const regions = structure.regions.filter((r) => r.geography_id === d.geography_id && (r.is_active || r.id === d.region_id));
  const types = lookupsOf(cfg, "ACCOUNT_TYPE", true).filter((l) => l.is_active || l.id === d.account_type_id);

  // Server-side search on the debounced name; on edit only once the name changes (never the account itself).
  const debouncedName = useDebouncedValue(d.name, 300);
  const renamed = !account || debouncedName.trim() !== account.name;
  const typing = useAccountDuplicates(renamed ? debouncedName : "", account?.id);
  const similar = renamed && debouncedName.trim().length >= 3 ? (typing.data ?? []) : [];

  const focusName = () =>
    window.setTimeout(() => {
      const el = document.getElementById(fieldId("name"));
      el?.scrollIntoView({ block: "center", behavior: "smooth" });
      el?.focus({ preventScroll: true });
    }, 50);

  const submit = () => {
    // Redesign: Save / Create are never disabled for a missing required field; pressing them marks it instead.
    if (!d.name.trim()) {
      setNameError("Account Name is required.");
      banner.showWarning("Please complete all required fields.");
      focusName();
      return;
    }
    // Same rule as leads and opportunities, and the Bulk Ownership Transfer: a transfer needs a reason.
    if (ownerChanged && !ownerReason.trim()) {
      setOwnerReasonError("Give a reason for changing the owner.");
      banner.showWarning("Please complete all required fields.");
      document.getElementById(fieldId("owner_reason"))?.focus();
      return;
    }
    setOwnerReasonError(undefined);
    const n = (v: string) => v.trim() || null;
    const payload: AccountPayload = {
      name: d.name.trim(), owner_id: d.owner_id, account_type_id: n(d.account_type_id), parent_account_id: d.parent_account_id,
      hq: n(d.hq), geography_id: n(d.geography_id), region_id: n(d.region_id), vertical_value_id: n(d.vertical_value_id),
      phone: n(d.phone), website: n(d.website), currency: d.currency, billing_address: n(d.billing_address), description: n(d.description),
      ...(privileged ? { is_strategic: d.is_strategic } : {}),
      ...(ownerChanged ? { owner_change_reason: ownerReason.trim(), ...(ownerFrom ? { owner_effective_date: ownerFrom } : {}) } : {}),
    };
    const onError = (err: Error) => {
      if (err instanceof ApiError && err.code === "POSSIBLE_DUPLICATE") {
        setConflicts(duplicatesOf(err.detail));
        banner.showWarning("Potential duplicate accounts found. Review them, then save again to create anyway.");
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      banner.showError(err instanceof ApiError ? err.message : "Could not save the account.");
    };
    if (account) {
      update.mutate(
        { id: account.id, ...payload },
        {
          onSuccess: (a) => {
            if (section) {
              banner.showSuccess(`${a.name} saved.`);
              section.onDone();
              return;
            }
            banner.showSuccess(`${a.name} saved.`, { persistThroughNavigation: true });
            router.push(`/accounts/${a.id}`);
          },
          onError,
        },
      );
      return;
    }
    create.mutate(
      { ...payload, ignore_duplicates: conflicts.length > 0 },
      {
        // User decision 2026-11-24: a new account stays open in edit mode (to carry on filling it in, add
        // documents), not the record. replace, so Back doesn't return to an empty New form.
        onSuccess: (a) => {
          banner.showSuccess(`${a.code} created as Fresh. Send it for approval from the account page when it's complete.`, {
            persistThroughNavigation: true,
          });
          router.replace(`/accounts/${a.id}/edit`);
        },
        onError,
      },
    );
  };
  const leaveGuard = useLeaveGuard(dirty && !pending, account ? () => submit() : undefined);

  // Once approved, the identity, visibility and reporting fields are an approver's to change (decision 2026-11-24,
  // enforced by the API); contact details, currency and description stay with the owner.
  const identityLocked = !!account && !privileged && (account.account_status === "Approved" || account.account_status === "Inactive");
  const lockHint = `Approved account: only a ${assigners} changes this.`;
  const lockBadge = identityLocked ? <Lock className="size-3.5 text-ink-muted" aria-label="Locked" /> : undefined;

  // --- Fields --------------------------------------------------------------------------------------
  const fName = (
    <Field
      label="Account Name"
      htmlFor={fieldId("name")}
      required={!identityLocked}
      error={nameError}
      badge={lockBadge}
      hint={identityLocked ? lockHint : "Legal or trading name, as the customer writes it"}
    >
      <Input
        id={fieldId("name")}
        disabled={identityLocked}
        className="h-11"
        placeholder="e.g. Gulf National Bank"
        aria-invalid={nameError ? true : undefined}
        value={d.name}
        onChange={(e) => {
          set({ name: e.target.value });
          setConflicts([]);
          if (e.target.value.trim()) setNameError(undefined);
        }}
      />
    </Field>
  );
  const fType = (
    <Field label="Account Type" badge={lockBadge} hint={identityLocked ? lockHint : undefined}>
      <ChoiceChips
        ariaLabel="Account type"
        disabled={identityLocked}
        options={types.map((t) => ({ value: t.id, label: t.label }))}
        value={d.account_type_id || null}
        onChange={(v) => set({ account_type_id: v ?? "" })}
        allowEmpty
      />
    </Field>
  );
  const fVertical = (
    <Field label="Industry / Vertical" htmlFor={fieldId("vertical")} badge={lockBadge} hint={identityLocked ? lockHint : undefined}>
      <NativeSelect id={fieldId("vertical")} disabled={identityLocked} value={d.vertical_value_id} onChange={(e) => set({ vertical_value_id: e.target.value })}>
        <option value="">Not set</option>
        {(vertical?.values ?? []).filter((v) => v.is_active || v.id === d.vertical_value_id).map((v) => (
          <option key={v.id} value={v.id}>{v.name}</option>
        ))}
      </NativeSelect>
    </Field>
  );
  const fParent = (
    <Field label="Parent Account" badge={lockBadge} hint={identityLocked ? lockHint : "For group companies"}>
      <AccountCombo disabled={identityLocked} value={d.parent_account_id} onChange={(id) => set({ parent_account_id: id })} selectableOnly={false} initialLabel={account?.parent_account_name || undefined} />
    </Field>
  );
  const fGeo = (
    <Field label="Geography" htmlFor={fieldId("geo")} badge={lockBadge} hint={identityLocked ? lockHint : undefined}>
      <NativeSelect id={fieldId("geo")} disabled={identityLocked} value={d.geography_id} onChange={(e) => set({ geography_id: e.target.value, region_id: "" })}>
        <option value="">Not set</option>
        {geographies.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
      </NativeSelect>
    </Field>
  );
  const fRegion = (
    <Field
      label="Region"
      htmlFor={fieldId("region")}
      badge={lockBadge}
      hint={identityLocked ? lockHint : d.geography_id ? undefined : "Regions follow the geography"}
    >
      <NativeSelect id={fieldId("region")} value={d.region_id} disabled={identityLocked || !d.geography_id} onChange={(e) => set({ region_id: e.target.value })}>
        <option value="">{d.geography_id ? "Not set" : "Choose a geography first"}</option>
        {regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
      </NativeSelect>
    </Field>
  );
  const fHq = (
    <Field label="HQ city" htmlFor={fieldId("hq")}>
      <Input id={fieldId("hq")} className="h-11" placeholder="e.g. Riyadh" value={d.hq} onChange={(e) => set({ hq: e.target.value })} />
    </Field>
  );
  const fCurrency = (
    <Field label="Account Currency" htmlFor={fieldId("cur")} hint="Default for transactions; each can use another">
      <NativeSelect id={fieldId("cur")} value={d.currency} onChange={(e) => set({ currency: e.target.value })}>
        {cfg.currencies.filter((c) => c.is_active || c.code === d.currency).map((c) => (
          <option key={c.code} value={c.code}>{c.code}</option>
        ))}
      </NativeSelect>
    </Field>
  );

  const fPhoneWeb = (
    <Grid>
      <Field label="Phone" htmlFor={fieldId("phone")} hint="Include the country code, e.g. +966">
        <Input id={fieldId("phone")} type="tel" className="h-11" value={d.phone} onChange={(e) => set({ phone: e.target.value })} />
      </Field>
      <Field label="Website" htmlFor={fieldId("web")}>
        <Input id={fieldId("web")} type="url" className="h-11" placeholder="https://" value={d.website} onChange={(e) => set({ website: e.target.value })} />
      </Field>
    </Grid>
  );
  const fBilling = (
    <Field label="Billing Address" htmlFor={fieldId("bill")}>
      <Textarea id={fieldId("bill")} value={d.billing_address} onChange={(e) => set({ billing_address: e.target.value })} />
    </Field>
  );
  const fOwner = (
    <Field label="Account Owner" hint={privileged ? "Searches people." : `Only a ${assigners} transfers ownership.`}>
      <ResourcePicker value={d.owner_id} onChange={(id) => set({ owner_id: id })} permission="account.create" disabled={!privileged} initialLabel={account?.owner_name} />
      {ownerChanged && account ? (
        <div className="mt-3 flex flex-col gap-3 rounded-control border border-warning-border bg-warning-wash px-3.5 py-3">
          <Field label="Reason for changing the owner" htmlFor={fieldId("owner_reason")} required error={ownerReasonError}>
            <Input id={fieldId("owner_reason")} className="h-10" maxLength={500} value={ownerReason} aria-invalid={!!ownerReasonError}
              placeholder="e.g. Owner left the company" onChange={(e) => setOwnerReason(e.target.value)} />
          </Field>
          <OwnerEffectiveDate entityType="account" entityId={account.id} id={fieldId("owner_from")} value={ownerFrom} onChange={setOwnerFrom} />
        </div>
      ) : null}
    </Field>
  );
  const fStrategic = (
    <Field label="Strategic Account" badge={privileged ? undefined : <Lock className="size-3.5 text-ink-muted" aria-label="Locked" />}>
      <label className="flex h-11 items-center gap-2 text-sm">
        <Checkbox checked={d.is_strategic} disabled={!privileged} onCheckedChange={(v) => set({ is_strategic: v === true })} />
        <span>Strategic <span className="text-xs text-ink-muted">· shown with a Strategic label everywhere</span></span>
      </label>
    </Field>
  );
  const fDescription = (
    <Field label="Description / Remarks" htmlFor={fieldId("desc")}>
      <Textarea id={fieldId("desc")} value={d.description} onChange={(e) => set({ description: e.target.value })} />
    </Field>
  );

  if (account && section) {
    const body: Record<AccountSection, React.ReactNode> = {
      organisation: (
        <>
          {fName}
          <TypingDuplicates duplicates={similar} />
          {fType}
          <Grid>
            {fVertical}
            {fParent}
          </Grid>
        </>
      ),
      location: (
        <Grid>
          {fGeo}
          {fRegion}
          {fHq}
          {fCurrency}
        </Grid>
      ),
      contact: (
        <>
          {fPhoneWeb}
          {fBilling}
        </>
      ),
      ownership: fOwner,
      strategic: <Grid>{fStrategic}</Grid>,
      notes: fDescription,
    };
    return (
      <>
        <InlineSectionForm
          title={section.title}
          label={`Edit ${section.title}`}
          onSubmit={submit}
          onCancel={section.onDone}
          pending={pending}
          saveReason={dirty ? null : "No changes to save."}
        >
          {body[section.key]}
        </InlineSectionForm>
        {leaveGuard.dialog}
      </>
    );
  }

  const typeName = types.find((t) => t.id === d.account_type_id)?.label;
  const geoName = geographies.find((g) => g.id === d.geography_id)?.name;
  const regionName = regions.find((r) => r.id === d.region_id)?.name;
  const location = [d.hq.trim(), regionName, geoName].filter(Boolean).join(" · ");

  return (
    <main className="min-w-0 flex-1 px-4 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-[1400px]">
        {account ? (
          <RecordBackBar code={account.code} editing href="/accounts" label="Accounts" />
        ) : (
          <div className="sticky top-14 md:top-0 z-20 -mx-4 border-b border-glass-line bg-glass-bar px-4 py-2.5 backdrop-blur-[var(--blur-bar)] sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
            <Link href="/accounts" className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-link">
              <ChevronLeft className="size-3.5" aria-hidden />
              Accounts
            </Link>
          </div>
        )}
        <header className="mt-1 mb-5">
          <h1 className="mb-2 flex flex-wrap items-center gap-2.5 text-4xl leading-[1.15] font-normal tracking-[-.03em] text-ink">
            {account ? d.name.trim() || account.name : "New account"}
            {account ? (
              <span className="flex translate-y-[3px] gap-2 tracking-normal">
                <TitlePill className="bg-brand-wash text-ink-body">{account.lifecycle_status}</TitlePill>
                <TitlePill className="bg-info-soft text-forecast-commit">Editing</TitlePill>
              </span>
            ) : null}
          </h1>
          <p className="text-sm text-ink-muted">
            {account
              ? `${account.code} · ${account.account_status} · ${account.engagement_status} · owned by ${account.owner_name}`
              : `Starts as Fresh. When it's complete, send it for approval; a ${assigners} approves it before it can be used in opportunities, activities or orders.`}
          </p>
          <PageBanner />
        </header>

        <form
          aria-label={account ? "Edit account" : "New account"}
          onSubmit={(e) => {
            e.preventDefault();
            if (!account || dirty) submit();
          }}
        >
          <DuplicateNotice duplicates={conflicts} hrefBase="/accounts" />
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
            <div className="flex min-w-0 flex-col gap-4">
              <FormSection n={1} idPrefix="acc" title="Organisation" note="Who the customer is. Only the name is required.">
                {fName}
                <TypingDuplicates duplicates={similar} />
                {fType}
                <Grid>
                  {fVertical}
                  {fParent}
                </Grid>
              </FormSection>

              <FormSection n={2} idPrefix="acc" title="Location">
                <Grid>
                  {fGeo}
                  {fRegion}
                  {fHq}
                  {fCurrency}
                </Grid>
              </FormSection>

              <FormSection n={3} idPrefix="acc" title="Contact details">
                {fPhoneWeb}
                {fBilling}
              </FormSection>

              <FormSection n={4} idPrefix="acc" title="Ownership" note={account ? "Ownership changes are kept in the history." : undefined}>
                {fOwner}
              </FormSection>

              <FormSection n={5} idPrefix="acc" title={`Set by ${assigners}`} note={privileged ? undefined : `Read-only: only a ${assigners} can change these.`}>
                <Grid>{fStrategic}</Grid>
              </FormSection>

              <FormSection n={6} idPrefix="acc" title="Notes & documents">
                {fDescription}
                {account ? (
                  <AttachmentsPanel entityType="account" entityId={account.id} />
                ) : (
                  <p className="text-xs text-ink-muted">Documents can be attached after the account is saved.</p>
                )}
              </FormSection>
            </div>

            <AccountRail
              name={d.name}
              typeName={typeName}
              location={location}
              currency={d.currency}
              strategic={d.is_strategic}
              status={account ? account.account_status : "Fresh"}
              hasName={!!d.name.trim()}
              similar={similar.length > 0 || conflicts.length > 0}
              onGoTo={focusName}
              editing={!!account}
            />
          </div>

          {account ? (
            <StickyActionBar
              secondary={
                <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-sm">
                  <span aria-hidden className={cn("size-2 flex-none rounded-full", dirty ? "bg-forecast-best" : "bg-table-header-border")} />
                  <b className="font-semibold text-ink" title={changes.map((k) => LABELS[k]).join(", ")}>
                    {dirty ? `${changes.length} unsaved change${changes.length === 1 ? "" : "s"}` : "No changes"}
                  </b>
                  <span className="text-ink-muted">{dirty ? changes.map((k) => LABELS[k]).join(" · ") : "The last saved version is shown."}</span>
                </span>
              }
            >
              <Button asChild variant="ghost">
                <Link href={`/accounts/${account.id}`}>Cancel</Link>
              </Button>
              <GatedButton type="button" variant="outline" reason={dirty ? null : "No changes to discard."} disabled={pending} onClick={() => setDiscarding(true)}>
                Discard changes
              </GatedButton>
              <GatedButton
                type="button"
                variant="outline"
                reason={!canSubmit ? "You can't send accounts for approval." : dirty ? "Save your changes first, then send it for approval." : submitReasonFor(account)}
                disabled={pending || sendForApproval.isPending}
                onClick={() => setConfirmSend(true)}
              >
                {sendForApproval.isPending ? <ButtonSpinner /> : <Send className="size-4" />} Send for approval
              </GatedButton>
              <GatedButton type="submit" reason={dirty ? null : "No changes to save."} disabled={pending}>
                {pending ? <ButtonSpinner /> : null}
                Save changes
              </GatedButton>
            </StickyActionBar>
          ) : (
            <StickyActionBar
              secondary={
                <Button asChild variant="ghost">
                  <Link href="/accounts">Cancel</Link>
                </Button>
              }
            >
              <Button type="submit" disabled={pending}>
                {pending ? <ButtonSpinner /> : null}
                {conflicts.length ? "Create anyway" : "Create account"}
              </Button>
            </StickyActionBar>
          )}
        </form>

        {leaveGuard.dialog}
        {account ? (
          <ConfirmationDialog
            open={confirmSend}
            onOpenChange={setConfirmSend}
            title="Send for approval?"
            message={`An account approver will review ${account.name}. You can't edit it while it waits; if it's sent back, you can change it and send it again.`}
            confirmLabel="Send for approval"
            confirmVariant="default"
            confirmDisabled={sendForApproval.isPending}
            onConfirm={() =>
              sendForApproval.mutate(account.id, {
                onSuccess: () => {
                  setConfirmSend(false);
                  banner.showSuccess(`${account.code} sent for approval.`, { persistThroughNavigation: true });
                  router.push(`/accounts/${account.id}`);
                },
                onError: (err) => {
                  setConfirmSend(false);
                  banner.showError(err instanceof ApiError ? err.message : "Could not send the account for approval.");
                },
              })
            }
          />
        ) : null}
        <ConfirmationDialog
          open={discarding}
          onOpenChange={setDiscarding}
          title="Discard changes?"
          message={`Your ${changes.length} unsaved change${changes.length === 1 ? "" : "s"} will be lost and the saved version shown again.`}
          confirmLabel="Discard"
          onConfirm={() => {
            setD(original);
            setOwnerReason("");
            setOwnerFrom("");
            setOwnerReasonError(undefined);
            setNameError(undefined);
            setDiscarding(false);
          }}
        />
      </div>
    </main>
  );
}

/** Right-hand rail (as the opportunity New page): a live preview of the account, then what is needed to save. */
function AccountRail({
  name, typeName, location, currency, strategic, status, hasName, similar, onGoTo, editing,
}: {
  name: string;
  typeName?: string;
  location: string;
  currency: string;
  strategic: boolean;
  status: string;
  hasName: boolean;
  similar: boolean;
  onGoTo: () => void;
  editing: boolean;
}) {
  const checks = [
    { key: "name", label: "Account Name", met: hasName },
    { key: "dup", label: "No similar account already exists", met: !similar },
  ];
  const done = checks.filter((c) => c.met).length;
  return (
    <aside aria-label="Summary" className="flex min-w-0 flex-col gap-3.5 lg:sticky lg:top-[120px]">
      <section className="flex flex-col gap-3 rounded-card border border-surface bg-tint p-5 shadow-card sm:p-6">
        <div className="text-xs text-ink-muted">Preview</div>
        <div>
          <div className="mb-1.5 flex flex-wrap gap-1.5">
            <TitlePill className="bg-warning-soft text-warning">{status}</TitlePill>
            {strategic ? <TitlePill className="bg-info-soft text-forecast-commit">Strategic</TitlePill> : null}
          </div>
          <div className={cn("text-xl font-semibold tracking-tight [overflow-wrap:anywhere]", name.trim() ? "text-ink" : "text-ink-muted")}>{name.trim() || "Untitled account"}</div>
          <div className="text-sm text-ink-muted">{typeName ?? "No account type yet"}</div>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-sm">
          <dt className="text-ink-muted">Location</dt>
          <dd className="text-right font-semibold text-ink">{location || "—"}</dd>
          <dt className="text-ink-muted">Currency</dt>
          <dd className="text-right font-semibold text-ink">{currency}</dd>
        </dl>
      </section>

      <section aria-labelledby="acc-reqs" className="flex flex-col gap-2.5 rounded-card border border-glass-line bg-glass-card p-5 shadow-card backdrop-blur-[var(--blur-card)] sm:p-6">
        <div className="flex items-baseline justify-between">
          <h2 id="acc-reqs" className="text-md font-semibold text-ink">{editing ? "Needed to save" : "Needed to create the account"}</h2>
          <span className={cn("text-xs font-bold tabular-nums", done === checks.length ? "text-success" : "text-warning")}>
            {done}/{checks.length}
          </span>
        </div>
        <ul className="flex flex-col gap-1.5 text-sm">
          {checks.map((c) => (
            <li key={c.key}>
              <button type="button" onClick={onGoTo} className="flex w-full items-center gap-2 text-left hover:underline">
                <span aria-hidden className={cn("flex size-4.5 flex-none items-center justify-center rounded-full", c.met ? "bg-brand text-white" : "border-2 border-field-border")}>
                  {c.met ? <Check className="size-3" strokeWidth={3} /> : null}
                </span>
                <span className={c.met ? "text-ink-muted" : "font-semibold text-ink"}>
                  <span className="sr-only">{c.met ? "Done: " : "Missing: "}</span>
                  {c.label}
                </span>
              </button>
            </li>
          ))}
        </ul>
        <p className="text-xs text-ink-muted">
          {editing ? "Owner changes are kept in the history." : "A similar account doesn't block saving: review it, then create anyway if it's a different customer."}
        </p>
      </section>
    </aside>
  );
}
