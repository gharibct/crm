"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";

import { WithDraft, draftContacts, fillForm, type DraftPrefill, type DraftRef } from "@/components/agents/draft-prefill";
import { AccountCombo } from "@/components/forms/account-combo";
import { FlowSelect } from "@/components/sales/flow-select";
import { EmptyState } from "@/components/forms/empty-state";
import { ButtonSpinner, Field } from "@/components/forms/form-primitives";
import { OwnerEffectiveDate } from "@/components/forms/owner-effective-date";
import { GatedButton } from "@/components/forms/gated-button";
import { useLeaveGuard } from "@/components/forms/leave-guard";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { InlineSectionForm } from "@/components/forms/section-edit";
import { StickyActionBar } from "@/components/forms/sticky-action-bar";
import { FormSection, RecordBackBar } from "@/components/opportunities/record-parts";
import { LoadingState, PageShell, ScreenState } from "@/components/shared/page-shell";
import { MainStatusBadge, SubStageBadge } from "@/components/shared/stage-badges";
import { PageBanner } from "@/components/shell/page-banner";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { useAccount } from "@/lib/api/accounts";
import { ApiError } from "@/lib/api/client";
import { defaultFlowId, flowOf, lookupsOf, stageById, stagesOf, useConfig, type ConfigBundle } from "@/lib/api/config";
import { useCreateLead, useLead, useUpdateLead, type Lead, type LeadPayload } from "@/lib/api/leads";
import { activeClassifications, selectableValues, useSalesStructure, type SalesStructure } from "@/lib/api/sales-structure";
import { REPORTING_CURRENCY, atRate, formatMoney, formatRate } from "@/lib/money";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";
import { useCan, useSession } from "@/stores/session";
import { LockedField } from "@/components/opportunities/opportunity-edit-layout";

// New / Edit lead (decision 2026-11-27; designed by dev from the redesign's form kit, logged in docs/UI_REDESIGN.md).
// A full page laid out like the account and opportunity forms: numbered section cards, a rail with a live preview
// and what is still needed to save, and a sticky action bar. Required: name, Approved account, owner, stage and every
// mandatory classification (SBU); the API enforces the same and is the authority. Stage changes after creation go
// through Change stage on the record (history), so Edit shows the stage read-only.


// Inline section editing on the lead's Overview (user decision 2026-12-03): the same form, limited to one card. Only
// that card's fields are checked; Save closes the card instead of leaving the page.
export type LeadSection = "lead" | "next" | "bant" | "classification";
const SECTION_KEYS: Record<LeadSection, (key: string) => boolean> = {
  lead: (k) => ["name", "account_id", "owner_id", "owner_change_reason", "sub_stage_id"].includes(k),
  next: () => false,
  bant: () => false,
  classification: (k) => k.startsWith("cls:"),
};
export type LeadSectionMode = { key: LeadSection; n?: number; title: string; onDone: () => void };

type Draft = {
  name: string;
  account_id: string | null;
  owner_id: string | null;
  sub_stage_id: string;
  currency: string;
  provisional_value: string;
  // null = calculated at the lead's rate; a string = what is held or was typed over it.
  indicative_value_usd: string | null;
  lead_type_id: string;
  lead_source_id: string;
  business_category_id: string;
  geography_id: string;
  region_id: string;
  next_step: string;
  next_follow_up_date: string;
  description: string;
  bant_budget: string;
  bant_authority: string;
  bant_need: string;
  bant_timeline: string;
  qualification_remarks: string;
  classifications: Record<string, string>;
};

function initial(lead: Lead | null, cfg: ConfigBundle, userId: string | undefined, preset: { account_id?: string }): Draft {
  const s = (v: string | number | null | undefined) => (v === null || v === undefined ? "" : String(v));
  return {
    name: lead?.name ?? "",
    account_id: lead?.account_id ?? preset.account_id ?? null,
    owner_id: lead?.owner_id ?? userId ?? null,
    sub_stage_id: lead?.sub_stage_id ?? stagesOf(cfg, "Lead", { openOnly: true, flowId: null })[0]?.id ?? "",
    currency: lead?.currency ?? "USD",
    provisional_value: s(lead?.provisional_value),
    indicative_value_usd: lead ? String(lead.indicative_value_usd) : null,
    lead_type_id: lead?.lead_type_id ?? "",
    lead_source_id: lead?.lead_source_id ?? "",
    business_category_id: lead?.business_category_id ?? "",
    geography_id: lead?.geography_id ?? "",
    region_id: lead?.region_id ?? "",
    next_step: lead?.next_step ?? "",
    next_follow_up_date: lead?.next_follow_up_date ?? "",
    description: lead?.description ?? "",
    bant_budget: lead?.bant_budget ?? "",
    bant_authority: lead?.bant_authority ?? "",
    bant_need: lead?.bant_need ?? "",
    bant_timeline: lead?.bant_timeline ?? "",
    qualification_remarks: lead?.qualification_remarks ?? "",
    classifications: { ...(lead?.classifications ?? {}) },
  };
}

function toPayload(d: Draft): LeadPayload {
  const nul = (v: string) => (v.trim() ? v.trim() : null);
  return {
    name: d.name.trim(),
    account_id: d.account_id!,
    sub_stage_id: d.sub_stage_id,
    owner_id: d.owner_id,
    currency: d.currency,
    provisional_value: d.provisional_value === "" ? null : Number(d.provisional_value),
    ...(d.currency !== REPORTING_CURRENCY && d.indicative_value_usd?.trim() ? { indicative_value_usd: Number(d.indicative_value_usd) } : {}),
    lead_type_id: nul(d.lead_type_id),
    lead_source_id: nul(d.lead_source_id),
    business_category_id: nul(d.business_category_id),
    geography_id: nul(d.geography_id),
    region_id: nul(d.region_id),
    next_step: nul(d.next_step),
    next_follow_up_date: nul(d.next_follow_up_date),
    description: nul(d.description),
    bant_budget: nul(d.bant_budget),
    bant_authority: nul(d.bant_authority),
    bant_need: nul(d.bant_need),
    bant_timeline: nul(d.bant_timeline),
    qualification_remarks: nul(d.qualification_remarks),
    classifications: Object.fromEntries(Object.entries(d.classifications).map(([k, v]) => [k, v || null])),
  };
}

/** /leads/new and /leads/<id>/edit. */
export function LeadFormView({ id, accountId, accountName, draft }: { id?: string; accountId?: string; accountName?: string; draft?: DraftRef }) {
  const config = useConfig();
  const structure = useSalesStructure();
  const lead = useLead(id ?? "", !!id);
  const canCreate = useCan("lead.create");
  if (config.isLoading || structure.isLoading || (id && lead.isLoading)) return <ScreenState><LoadingState /></ScreenState>;
  const failed = config.isError ? config : structure.isError ? structure : id && lead.isError ? lead : null;
  if (failed || !config.data || !structure.data || (id && !lead.data)) {
    return <ScreenState><QueryErrorState error={failed?.error ?? null} onRetry={() => failed?.refetch()} /></ScreenState>;
  }
  if (!id && !canCreate) {
    return (
      <PageShell crumbs={[{ label: "Leads", href: "/leads" }, { label: "New" }]} title="New lead">
        <EmptyState>Only sales roles (Salesperson, Sales Manager, Sales Head, Administrator) create leads.</EmptyState>
      </PageShell>
    );
  }
  const [cfg, sales] = [config.data, structure.data];
  return (
    <WithDraft source={draft}>
      {(prefill) => <LeadForm cfg={cfg} structure={sales} lead={lead.data ?? null} preset={{ account_id: accountId, account_name: accountName }} prefill={prefill} />}
    </WithDraft>
  );
}

/** A numbered form card (shared FormSection) with the two-column field grid. */
function Section({ n, title, note, children }: { n: number; title: string; note?: string; children: React.ReactNode }) {
  return (
    <FormSection n={n} idPrefix="lead" title={title} note={note}>
      <div className="grid gap-x-6 gap-y-[18px] sm:grid-cols-2">{children}</div>
    </FormSection>
  );
}

type Need = { key: string; label: string; met: boolean };

/** Right-hand rail, as on the account and opportunity forms: a live preview, then what is needed to save. */
function LeadRail({
  cfg,
  d,
  accountName,
  checks,
  editing,
  onGoTo,
}: {
  cfg: ConfigBundle;
  d: Draft;
  accountName: string;
  checks: Need[];
  editing: boolean;
  onGoTo: (key: string) => void;
}) {
  const stage = stageById(cfg, d.sub_stage_id);
  const done = checks.filter((c) => c.met).length;
  const value = d.provisional_value === "" ? null : Number(d.provisional_value);
  return (
    <aside aria-label="Summary" className="flex min-w-0 flex-col gap-3.5 lg:sticky lg:top-[120px]">
      <section className="flex flex-col gap-3 rounded-card border border-surface bg-tint p-5 shadow-card sm:p-6">
        <div className="text-xs text-ink-muted">Preview</div>
        <div>
          <div className="mb-1.5 flex flex-wrap gap-1.5">
            <MainStatusBadge status="Lead" />
            {stage ? <SubStageBadge name={stage.name} /> : null}
          </div>
          <div className={cn("text-xl font-semibold tracking-tight [overflow-wrap:anywhere]", d.name.trim() ? "text-ink" : "text-ink-muted")}>
            {d.name.trim() || "Untitled lead"}
          </div>
          <div className="text-sm text-ink-muted">{accountName || "No account yet"}</div>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-sm">
          <dt className="text-ink-muted">Indicative value</dt>
          <dd className="text-right font-semibold text-ink tabular-nums">{value ? formatMoney(value, d.currency) : "—"}</dd>
          <dt className="text-ink-muted">In the pipeline</dt>
          <dd className="text-right font-semibold text-ink">Never</dd>
        </dl>
      </section>

      <section aria-labelledby="lead-reqs" className="flex flex-col gap-2.5 rounded-card border border-glass-line bg-glass-card p-5 shadow-card backdrop-blur-[var(--blur-card)] sm:p-6">
        <div className="flex items-baseline justify-between">
          <h2 id="lead-reqs" className="text-md font-semibold text-ink">
            {editing ? "Needed to save" : "Needed to create a lead"}
          </h2>
          <span className={cn("text-xs font-bold tabular-nums", done === checks.length ? "text-success" : "text-warning")}>
            {done}/{checks.length}
          </span>
        </div>
        <ul className="flex flex-col gap-1.5 text-sm">
          {checks.map((c) => (
            <li key={c.key}>
              <button type="button" onClick={() => onGoTo(c.key)} className="flex w-full items-center gap-2 text-left hover:underline">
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
        <p className="text-xs text-ink-muted">Need (BANT) is not needed to save, but it is required to convert the lead into an opportunity.</p>
      </section>
    </aside>
  );
}

export function LeadForm({
  cfg,
  structure,
  lead,
  preset,
  section,
  prefill,
}: {
  cfg: ConfigBundle;
  structure: SalesStructure;
  lead: Lead | null;
  preset: { account_id?: string; account_name?: string };
  section?: LeadSectionMode; // inline: only this Overview card's fields
  prefill?: DraftPrefill; // New: from an assistant draft
}) {
  const editing = !!lead;
  const router = useRouter();
  const user = useSession((s) => s.user);
  const banner = usePageBanner();
  const create = useCreateLead();
  const update = useUpdateLead();
  const original = React.useMemo(() => initial(lead, cfg, user?.id, preset), [lead?.id, lead?.updated_at]); // eslint-disable-line react-hooks/exhaustive-deps -- the saved record is the baseline for this visit
  const [d, setD] = React.useState<Draft>(() => fillForm(original, prefill?.values));
  // New only: the stage flow, the default one unless picked (decision 2026-12-11); an edit shows the record's.
  const [flowId, setFlowId] = React.useState<string | null>(() => (lead ? flowOf(cfg, "Lead", lead.flow_id) : ((prefill?.values.flow_id as string | undefined) ?? defaultFlowId(cfg, "Lead"))));
  const [ownerReason, setOwnerReason] = React.useState("");
  const [ownerFrom, setOwnerFrom] = React.useState("");
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));
  const canAssign = useCan("lead.reassign");
  const classes = activeClassifications(structure);
  const regions = structure.regions.filter((r) => r.is_active && (!d.geography_id || r.geography_id === d.geography_id));
  const dirty = JSON.stringify(d) !== JSON.stringify(original) || !!ownerReason;
  const ownerChanged = editing && d.owner_id !== lead.owner_id;
  const pending = create.isPending || update.isPending;
  const account = useAccount(d.account_id && d.account_id !== lead?.account_id ? d.account_id : "");
  const accountName = !d.account_id ? "" : d.account_id === lead?.account_id ? lead.account_name : (account.data?.name ?? preset.account_name ?? "");
  // New: the currency follows the account's until one is picked.
  const [currencyPicked, setCurrencyPicked] = React.useState(!!lead || !!prefill?.values.currency);
  const currency = currencyPicked ? d.currency : account.data?.currency || d.currency;
  // A saved lead keeps its rate; a new lead or a changed currency takes the Administrator's.
  const rate = lead && currency === lead.currency ? lead.exchange_rate : currency === REPORTING_CURRENCY ? 1 : (cfg.currencies.find((c) => c.code === currency)?.rate_to_usd ?? 1);
  const foreign = currency !== REPORTING_CURRENCY;
  const draft: Draft = { ...d, currency };
  const checks: Need[] = [
    { key: "name", label: "Lead name", met: !!d.name.trim() },
    { key: "account_id", label: "Approved account", met: !!d.account_id },
    { key: "owner_id", label: "Owner", met: !!d.owner_id },
    { key: "sub_stage_id", label: "Stage", met: !!d.sub_stage_id },
    ...classes.filter((c) => c.is_mandatory).map((c) => ({ key: `cls:${c.id}`, label: c.name, met: !!d.classifications[c.id] })),
  ];
  const goTo = (key: string) => {
    const id = key === "name" ? "f-name" : key === "sub_stage_id" ? "f-stage" : key.startsWith("cls:") ? `f-cls-${key.slice(4)}` : `f-${key}`;
    const el = document.getElementById(id);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
    el?.focus({ preventScroll: true });
  };

  const submit = () => {
    const errs: Record<string, string> = {};
    if (!d.name.trim()) errs.name = "Give the lead a name.";
    if (!d.account_id) errs.account_id = "Choose an Approved account.";
    if (!d.owner_id) errs.owner_id = "Choose the owner.";
    if (!d.sub_stage_id) errs.sub_stage_id = "Choose the stage.";
    for (const c of classes) if (c.is_mandatory && !d.classifications[c.id]) errs[`cls:${c.id}`] = `${c.name} is required.`;
    if (ownerChanged && !ownerReason.trim()) errs.owner_change_reason = "Give a reason for changing the owner.";
    // Inline, a gap in another card never blocks this one (the API stays the authority).
    if (section) for (const k of Object.keys(errs)) if (!SECTION_KEYS[section.key](k)) delete errs[k];
    setErrors(errs);
    if (Object.keys(errs).length) {
      banner.showError("Please fill in the highlighted fields.");
      document.querySelector("[aria-invalid=true]")?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    const onError = (err: Error) => banner.showError(err instanceof ApiError ? err.message : "Could not save the lead.");
    const payload = toPayload(draft);
    if (lead) {
      const { sub_stage_id: _stage, ...rest } = payload;
      void _stage;
      update.mutate(
        {
          id: lead.id,
          ...rest,
          ...(ownerChanged ? { owner_change_reason: ownerReason.trim(), ...(ownerFrom ? { owner_effective_date: ownerFrom } : {}) } : {}),
        },
        {
          onSuccess: () => {
            banner.showSuccess(`${lead.code} saved.`);
            if (section) section.onDone();
            else router.push(`/leads/${lead.id}`);
          },
          onError,
        },
      );
    } else {
      create.mutate({ ...payload, flow_id: flowId, ...draftContacts(prefill) }, {
        onSuccess: (saved) => {
          prefill?.onSaved(saved.id);
          banner.showSuccess(`${saved.code} created.`);
          router.push(`/leads/${saved.id}`);
        },
        onError,
      });
    }
  };
  const leaveGuard = useLeaveGuard(dirty && !pending, editing ? submit : undefined);
  const err = (k: string) => errors[k];
  const lookupSelect = (key: "lead_type_id" | "lead_source_id" | "business_category_id", category: "LEAD_TYPE" | "LEAD_SOURCE" | "BUSINESS_CATEGORY", label: string) => (
    <Field label={label} htmlFor={`f-${key}`}>
      <NativeSelect id={`f-${key}`} value={d[key]} onChange={(e) => set({ [key]: e.target.value })}>
        <option value="">Not set</option>
        {lookupsOf(cfg, category, true)
          .filter((l) => l.is_active || l.id === original[key])
          .map((l) => (
            <option key={l.id} value={l.id}>
              {l.label}
            </option>
          ))}
      </NativeSelect>
    </Field>
  );
  const text = (key: keyof Draft, label: string, multi = false) => (
    <Field label={label} htmlFor={`f-${key}`} className={multi ? "sm:col-span-2" : undefined}>
      {multi ? (
        <Textarea id={`f-${key}`} value={d[key] as string} onChange={(e) => set({ [key]: e.target.value })} />
      ) : (
        <Input id={`f-${key}`} className="h-11" value={d[key] as string} onChange={(e) => set({ [key]: e.target.value })} />
      )}
    </Field>
  );

  const leadFields = (
    <>
      <Field label="Lead name" htmlFor="f-name" required error={err("name")} className="sm:col-span-2">
        <Input id="f-name" className="h-11" aria-invalid={!!err("name")} value={d.name} onChange={(e) => set({ name: e.target.value })} />
      </Field>
      <Field label="Account" required error={err("account_id")} hint="Only Approved accounts can be selected.">
        <div id="f-account_id" aria-invalid={!!err("account_id")}>
          <AccountCombo value={d.account_id} onChange={(id) => set({ account_id: id })} initialLabel={lead?.account_name ?? preset.account_name} />
        </div>
      </Field>
      <Field label="Owner" required error={err("owner_id")}>
        <div id="f-owner_id">
          <ResourcePicker
            value={d.owner_id}
            onChange={(id) => set({ owner_id: id })}
            permission="lead.create"
            disabled={!canAssign}
            initialLabel={d.owner_id === lead?.owner_id ? lead?.owner_name : d.owner_id === user?.id ? user?.full_name : undefined}
          />
        </div>
      </Field>
      {ownerChanged ? (
        <Field label="Reason for changing the owner" htmlFor="f-owner-reason" required error={err("owner_change_reason")} className="sm:col-span-2">
          <Input id="f-owner-reason" className="h-11" aria-invalid={!!err("owner_change_reason")} value={ownerReason} onChange={(e) => setOwnerReason(e.target.value)} />
        </Field>
      ) : null}
      {ownerChanged ? (
        <OwnerEffectiveDate entityType="lead" entityId={lead.id} id="f-owner-from" className="sm:col-span-2" value={ownerFrom} onChange={setOwnerFrom} />
      ) : null}
      {!editing ? (
        <div className="sm:col-span-2 empty:hidden">
          <FlowSelect
            cfg={cfg}
            status="Lead"
            id="f-flow"
            value={flowId}
            hint="The stages this lead moves through; it can be switched later."
            onChange={(f) => {
              setFlowId(f);
              set({ sub_stage_id: stagesOf(cfg, "Lead", { openOnly: true, flowId: f })[0]?.id ?? "" });
            }}
          />
        </div>
      ) : null}
      <Field label="Stage" htmlFor="f-stage" required error={err("sub_stage_id")} hint={editing ? "Use Change stage on the lead to move it (recorded in its history)." : undefined}>
        <NativeSelect id="f-stage" value={d.sub_stage_id} disabled={editing} onChange={(e) => set({ sub_stage_id: e.target.value })}>
          {stagesOf(cfg, "Lead", { openOnly: true, includeInactive: editing, flowId }).map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field label="Currency" htmlFor="f-currency" hint={editing ? undefined : "Defaults to the account's currency."}>
        <NativeSelect
          id="f-currency"
          value={currency}
          onChange={(e) => {
            setCurrencyPicked(true);
            set({ currency: e.target.value, indicative_value_usd: null });
          }}
        >
          {cfg.currencies
            .filter((c) => c.is_active || c.code === original.currency)
            .map((c) => (
              <option key={c.code} value={c.code}>
                {c.code}
              </option>
            ))}
        </NativeSelect>
      </Field>
      {foreign ? (
        <LockedField label="Exchange rate to USD" value={formatRate(currency, rate)} help="Set by the Administrator; the record keeps the rate it was created with." />
      ) : null}
      <Field label={`Indicative value (${currency})`} htmlFor="f-value" hint="Optional; never counted in the pipeline. Becomes the first opportunity line's value at Convert.">
        <Input
          id="f-value"
          type="number"
          min={0}
          className="h-11"
          value={d.provisional_value}
          onChange={(e) =>
            set({
              provisional_value: e.target.value,
              indicative_value_usd: lead && currency === lead.currency && Number(e.target.value) === lead.indicative_value ? String(lead.indicative_value_usd) : null,
            })
          }
        />
      </Field>
      {foreign ? (
        <Field label={`Indicative value (${REPORTING_CURRENCY})`} htmlFor="f-value-usd" hint="Calculated at the rate; you can change it.">
          <Input
            id="f-value-usd"
            type="number"
            min={0}
            className="h-11"
            value={d.indicative_value_usd ?? (d.provisional_value ? String(atRate(Number(d.provisional_value), rate)) : "")}
            onChange={(e) => set({ indicative_value_usd: e.target.value })}
            onBlur={() => d.indicative_value_usd?.trim() === "" && set({ indicative_value_usd: null })}
          />
        </Field>
      ) : null}
    </>
  );
  const nextFields = (
    <>
      {text("next_step", "Next step")}
      <Field label="Follow-up date" htmlFor="f-follow">
        <Input id="f-follow" type="date" className="h-11" value={d.next_follow_up_date} onChange={(e) => set({ next_follow_up_date: e.target.value })} />
      </Field>
    </>
  );
  const bantFields = (
    <>
      {text("bant_budget", "Budget")}
      {text("bant_authority", "Authority")}
      {text("bant_need", "Need (required to convert into an opportunity)", true)}
      {text("bant_timeline", "Timeline")}
      {text("qualification_remarks", "Qualification remarks", true)}
    </>
  );
  const classificationFields = (
    <>
      {classes.map((c) => (
        <Field key={c.id} label={c.name} htmlFor={`f-cls-${c.id}`} required={c.is_mandatory} error={err(`cls:${c.id}`)}>
          <NativeSelect
            id={`f-cls-${c.id}`}
            aria-invalid={!!err(`cls:${c.id}`)}
            value={d.classifications[c.id] ?? ""}
            onChange={(e) => set({ classifications: { ...d.classifications, [c.id]: e.target.value } })}
          >
            <option value="">{c.code === "VERTICAL" && !editing ? "From the account" : "Not set"}</option>
            {selectableValues(c, d.classifications, original.classifications[c.id]).map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </NativeSelect>
        </Field>
      ))}
      {lookupSelect("lead_type_id", "LEAD_TYPE", "Lead type")}
      {lookupSelect("lead_source_id", "LEAD_SOURCE", "Lead source")}
      {lookupSelect("business_category_id", "BUSINESS_CATEGORY", "Business category")}
      <Field label="Geography" htmlFor="f-geo">
        <NativeSelect id="f-geo" value={d.geography_id} onChange={(e) => set({ geography_id: e.target.value, region_id: "" })}>
          <option value="">Not set</option>
          {structure.geographies
            .filter((g) => g.is_active || g.id === original.geography_id)
            .map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
        </NativeSelect>
      </Field>
      <Field label="Region" htmlFor="f-region">
        <NativeSelect id="f-region" value={d.region_id} onChange={(e) => set({ region_id: e.target.value })}>
          <option value="">Not set</option>
          {regions.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </NativeSelect>
      </Field>
      {text("description", "Description", true)}
    </>
  );

  if (lead && section) {
    const body = { lead: leadFields, next: nextFields, bant: bantFields, classification: classificationFields }[section.key];
    return (
      <>
        <InlineSectionForm
          n={section.n}
          title={section.title}
          label={`Edit ${section.title}`}
          onSubmit={submit}
          onCancel={section.onDone}
          pending={pending}
          saveReason={dirty ? null : "No changes to save."}
        >
          <div className="grid gap-x-6 gap-y-[18px] sm:grid-cols-2">{body}</div>
        </InlineSectionForm>
        {leaveGuard.dialog}
      </>
    );
  }

  return (
    <main className="min-w-0 flex-1 px-4 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-[1400px]">
        {lead ? <RecordBackBar code={lead.code} href={`/leads/${lead.id}`} label="Leads" editing /> : <RecordBackBar code="New" href="/leads" label="Leads" />}
        <header className="mt-1 mb-5">
          <h1 className="mb-2 text-4xl leading-[1.15] font-normal tracking-[-.03em] text-ink">{lead ? `Edit ${lead.name}` : "New lead"}</h1>
          <p className="text-sm text-ink-muted">
            {lead
              ? `${lead.code} · ${lead.account_name} · owned by ${lead.owner_name}`
              : "Interest being qualified. Start with what you know; convert it into an opportunity once the need is clear."}
          </p>
          <PageBanner />
        </header>
        <form
          className="pb-28"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
            <div className="flex min-w-0 flex-col gap-4">
              <Section n={1} title="The lead" note="Who it is for, who owns it and where it stands.">
                {leadFields}
              </Section>

              <Section n={2} title="Next step">
                {nextFields}
              </Section>

              <Section n={3} title="Qualification (BANT)" note="Need is required before the lead can be converted into an opportunity.">
                {bantFields}
              </Section>

              <Section n={4} title="Classification & source">
                {classificationFields}
              </Section>
            </div>

            <LeadRail cfg={cfg} d={draft} accountName={accountName} checks={checks} editing={editing} onGoTo={goTo} />
          </div>

          <StickyActionBar
            secondary={
              <Button asChild variant="ghost">
                <Link href={lead ? `/leads/${lead.id}` : "/leads"}>Cancel</Link>
              </Button>
            }
          >
            <GatedButton type="submit" reason={editing && !dirty ? "No changes to save." : null} disabled={pending} className={cn(pending && "opacity-80")}>
              {pending ? <ButtonSpinner /> : null}
              {lead ? "Save changes" : "Create lead"}
            </GatedButton>
          </StickyActionBar>
        </form>
      </div>
      {leaveGuard.dialog}
    </main>
  );
}
