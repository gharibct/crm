"use client";

import * as React from "react";
import { Plus, Trash2 } from "lucide-react";

import { AttachmentsPanel } from "@/components/attachments/attachments-panel";
import { AccountCombo } from "@/components/forms/account-combo";
import { ButtonSpinner, Field } from "@/components/forms/form-primitives";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { ASSIGNING_ROLES } from "@/lib/api/auth";
import { ApiError } from "@/lib/api/client";
import {
  MAIN_STATUSES,
  lookupsOf,
  requiredFields,
  stageById,
  stagesOf,
  useConfig,
  type MainStatus,
} from "@/lib/api/config";
import {
  useCreateInitiative,
  useUpdateInitiative,
  type Contributor,
  type Initiative,
  type InitiativePayload,
} from "@/lib/api/initiatives";
import { activeClassifications, byCode, selectableValues, useSalesStructure } from "@/lib/api/sales-structure";
import { usePageBanner } from "@/stores/page-banner";
import { useRole, useSession } from "@/stores/session";

export type InitiativePreset = { account_id?: string; account_name?: string; follow_on_of_id?: string; name?: string };

const SELLER_ROLES = ["SALESPERSON", "SALES_MANAGER", "SALES_HEAD"] as const;

/** Right-drawer create/edit form. `si === null` means create. Main Status / Sub-Stage of
 *  an existing record change only through the transition dialog (keeps history). */
export function InitiativeFormDrawer({
  open,
  si,
  preset,
  onClose,
  onSaved,
}: {
  open: boolean;
  si: Initiative | null;
  preset?: InitiativePreset;
  onClose: () => void;
  onSaved?: (si: Initiative) => void;
}) {
  const config = useConfig();
  const structure = useSalesStructure();
  const ready = !!config.data && !!structure.data;
  return (
    <Sheet open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetContent className="lg:w-[56%]">
        {ready ? (
          <InitiativeForm key={si?.id ?? "new"} si={si} preset={preset} onClose={onClose} onSaved={onSaved} />
        ) : (
          <SheetHeader>
            <SheetTitle>Loading…</SheetTitle>
          </SheetHeader>
        )}
      </SheetContent>
    </Sheet>
  );
}

type Draft = Record<
  | "name" | "main_status" | "sub_stage_id" | "currency" | "provisional_value" | "probability" | "probability_justification"
  | "expected_close_date" | "next_step" | "next_follow_up_date" | "description" | "bant_budget" | "bant_authority"
  | "bant_need" | "bant_timeline" | "qualification_remarks" | "lead_type_id" | "lead_source_id" | "business_category_id"
  | "geography_id" | "region_id" | "sales_team_id" | "closure_remarks",
  string
> & { account_id: string | null; owner_id: string | null; classifications: Record<string, string>; contributors: Contributor[] };

function initial(si: Initiative | null, preset: InitiativePreset | undefined, userId: string | undefined, firstStage: string, firstProb: number): Draft {
  const s = (v: string | number | null | undefined) => (v === null || v === undefined ? "" : String(v));
  return {
    name: si?.name ?? preset?.name ?? "",
    account_id: si?.account_id ?? preset?.account_id ?? null,
    owner_id: si?.owner_id ?? userId ?? null,
    main_status: si?.main_status ?? "Prospect",
    sub_stage_id: si?.sub_stage_id ?? firstStage,
    currency: si?.currency ?? "USD",
    provisional_value: s(si?.provisional_value),
    probability: s(si?.probability ?? firstProb),
    probability_justification: si?.probability_justification ?? "",
    expected_close_date: si?.expected_close_date ?? "",
    next_step: si?.next_step ?? "",
    next_follow_up_date: si?.next_follow_up_date ?? "",
    description: si?.description ?? "",
    bant_budget: si?.bant_budget ?? "",
    bant_authority: si?.bant_authority ?? "",
    bant_need: si?.bant_need ?? "",
    bant_timeline: si?.bant_timeline ?? "",
    qualification_remarks: si?.qualification_remarks ?? "",
    lead_type_id: si?.lead_type_id ?? "",
    lead_source_id: si?.lead_source_id ?? "",
    business_category_id: si?.business_category_id ?? "",
    geography_id: si?.geography_id ?? "",
    region_id: si?.region_id ?? "",
    sales_team_id: si?.sales_team_id ?? "",
    closure_remarks: si?.closure_remarks ?? "",
    classifications: { ...(si?.classifications ?? {}) },
    contributors: (si?.contributors ?? []).map((c) => ({ user_id: c.user_id, role_id: c.role_id })),
  };
}

function InitiativeForm({ si, preset, onClose, onSaved }: { si: Initiative | null; preset?: InitiativePreset; onClose: () => void; onSaved?: (si: Initiative) => void }) {
  const cfg = useConfig().data;
  const structure = useSalesStructure().data;
  const user = useSession((s) => s.user);
  const role = useRole();
  const firstStage = stagesOf(cfg, "Prospect", { openOnly: true })[0];
  const [d, setD] = React.useState<Draft>(() => initial(si, preset, user?.id, firstStage?.id ?? "", firstStage?.probability ?? 0));
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const create = useCreateInitiative();
  const update = useUpdateInitiative();
  const banner = usePageBanner();
  const pending = create.isPending || update.isPending;
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));

  // Closed, discontinued or on an Inactive account: commercial fields are locked.
  const locked = !!si && (!si.is_open || si.account_status === "Inactive");
  const stage = stageById(cfg, d.sub_stage_id);
  const required = requiredFields(cfg, d.sub_stage_id);
  const isOpportunity = d.main_status === "Opportunity";
  const canOverride = !!role && !!cfg?.settings.probability_override_roles.includes(role);
  const canAssign = !!role && ASSIGNING_ROLES.includes(role);
  const overriding = !!stage && Number(d.probability) !== stage.probability;
  const classes = activeClassifications(structure);
  const vertical = byCode(structure, "VERTICAL");
  const hasLineItems = (si?.line_item_count ?? 0) > 0;
  const regions = (structure?.regions ?? []).filter((r) => r.geography_id === d.geography_id && (r.is_active || r.id === d.region_id));
  const teams = (structure?.teams ?? []).filter((t) => t.is_active || t.id === d.sales_team_id);

  const setStatus = (status: MainStatus) => {
    const s = stagesOf(cfg, status, { openOnly: true })[0];
    set({ main_status: status, sub_stage_id: s?.id ?? "", probability: String(s?.probability ?? 0), probability_justification: "" });
  };

  const validate = (): boolean => {
    const e: Record<string, string> = {};
    if (!d.name.trim()) e.name = "Sales Initiative name is required.";
    if (!d.account_id) e.account_id = "Select an Approved account.";
    if (isOpportunity && !d.bant_need.trim()) e.bant_need = "An Opportunity needs a specific business requirement.";
    if (isOpportunity && !hasLineItems && !(Number(d.provisional_value) > 0)) e.provisional_value = "An Opportunity needs a preliminary estimated value.";
    if (required.has("expected_close_date") && !d.expected_close_date) e.expected_close_date = `Mandatory at ${stage?.name}.`;
    if (required.has("business_category_id") && !d.business_category_id) e.business_category_id = `Mandatory at ${stage?.name}.`;
    const p = Number(d.probability);
    if (!(p >= 0 && p <= 100)) e.probability = "Must be between 0 and 100.";
    if (overriding && !d.probability_justification.trim()) e.probability_justification = "Required when overriding the default probability.";
    for (const c of classes) if (c.is_mandatory && !d.classifications[c.id]) e[`cls:${c.id}`] = `${c.name} is required.`;
    if (d.contributors.some((c) => !c.user_id || !c.role_id)) e.contributors = "Select a person and a role for every contributor.";
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const submit = (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!validate()) {
      banner.showError("Please fix the highlighted fields.");
      return;
    }
    const onError = (err: Error) => banner.showError(err instanceof ApiError ? err.message : "Could not save the Sales Initiative.");
    const done = (saved: Initiative, message: string) => {
      banner.showSuccess(message);
      onSaved?.(saved);
      onClose();
    };
    const nul = (v: string) => (v.trim() ? v.trim() : null);
    if (locked && si) {
      update.mutate(
        { id: si.id, description: nul(d.description), closure_remarks: nul(d.closure_remarks), qualification_remarks: nul(d.qualification_remarks), contributors: d.contributors },
        { onSuccess: (saved) => done(saved, `${saved.code} updated.`), onError }
      );
      return;
    }
    const payload: InitiativePayload = {
      name: d.name.trim(),
      account_id: d.account_id!,
      main_status: d.main_status as MainStatus,
      sub_stage_id: d.sub_stage_id,
      owner_id: d.owner_id,
      sales_team_id: nul(d.sales_team_id),
      geography_id: nul(d.geography_id),
      region_id: nul(d.region_id),
      lead_type_id: nul(d.lead_type_id),
      lead_source_id: nul(d.lead_source_id),
      business_category_id: nul(d.business_category_id),
      currency: d.currency,
      provisional_value: d.provisional_value ? Number(d.provisional_value) : null,
      probability: Number(d.probability),
      probability_justification: overriding ? d.probability_justification.trim() : null,
      expected_close_date: nul(d.expected_close_date),
      next_step: nul(d.next_step),
      next_follow_up_date: nul(d.next_follow_up_date),
      description: nul(d.description),
      bant_budget: nul(d.bant_budget),
      bant_authority: nul(d.bant_authority),
      bant_need: nul(d.bant_need),
      bant_timeline: nul(d.bant_timeline),
      qualification_remarks: nul(d.qualification_remarks),
      classifications: Object.fromEntries(classes.map((c) => [c.id, d.classifications[c.id] || null])),
      contributors: d.contributors,
    };
    if (si) {
      const { main_status: _m, sub_stage_id: _s, ...changes } = payload;
      void _m;
      void _s;
      update.mutate({ id: si.id, ...changes }, { onSuccess: (saved) => done(saved, `${saved.code} updated.`), onError });
    } else {
      create.mutate({ ...payload, follow_on_of_id: preset?.follow_on_of_id ?? null }, { onSuccess: (saved) => done(saved, `${saved.code} created.`), onError });
    }
  };

  const lookupSelect = (key: "lead_type_id" | "lead_source_id" | "business_category_id", category: "LEAD_TYPE" | "LEAD_SOURCE" | "BUSINESS_CATEGORY", labelText: string) => (
    <Field label={labelText} htmlFor={`si-${key}`} required={key === "business_category_id" && required.has(key)} error={errors[key]}>
      <NativeSelect id={`si-${key}`} value={d[key]} disabled={locked} onChange={(e) => set({ [key]: e.target.value } as Partial<Draft>)}>
        <option value="">Not set</option>
        {lookupsOf(cfg, category, true)
          .filter((l) => l.is_active || l.id === d[key])
          .map((l) => (
            <option key={l.id} value={l.id}>
              {l.label}
            </option>
          ))}
      </NativeSelect>
    </Field>
  );

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <SheetHeader>
        <SheetTitle>{si ? `Edit ${si.code}` : "New Sales Initiative"}</SheetTitle>
        <SheetDescription>{si ? si.name : "One record from Prospect through Lead to Opportunity. Fields marked * are required."}</SheetDescription>
      </SheetHeader>

      <div className="flex-1 space-y-6 overflow-y-auto px-6 py-4">
        {locked ? (
          <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
            {si?.account_status === "Inactive"
              ? "The account is Inactive, so this initiative cannot progress."
              : "This initiative is closed or discontinued and cannot be reopened."}{" "}
            Only description, remarks, contributors and attachments can change.
          </p>
        ) : null}

        <Section title="Engagement">
          <Field label="Sales Initiative name" htmlFor="si-name" required error={errors.name} className="col-span-2">
            <Input id="si-name" className="h-11" value={d.name} disabled={locked} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. ABC Bank – GenAI Customer Service Assistant" />
          </Field>
          <Field label="Account" required error={errors.account_id} hint="Only Approved accounts can be selected.">
            <AccountCombo value={d.account_id} onChange={(id) => set({ account_id: id })} disabled={locked || !!preset?.follow_on_of_id} initialLabel={si?.account_name ?? preset?.account_name} />
          </Field>
          <Field label="Sales Owner" required hint={canAssign ? "Selling is never restricted by team, geography or classification." : "Only managers assign initiatives to others."}>
            <ResourcePicker value={d.owner_id} onChange={(id) => set({ owner_id: id, sales_team_id: "" })} roleCodes={SELLER_ROLES} disabled={locked || !canAssign} initialLabel={si?.owner_name} />
          </Field>
          <Field label="Accountable Sales Team" htmlFor="si-team" hint="Auto-assigned when the owner is in one team; choose when in several.">
            <NativeSelect id="si-team" value={d.sales_team_id} disabled={locked} onChange={(e) => set({ sales_team_id: e.target.value })}>
              <option value="">Automatic</option>
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Main Status" htmlFor="si-status">
              <NativeSelect id="si-status" value={d.main_status} disabled={!!si} onChange={(e) => setStatus(e.target.value as MainStatus)}>
                {MAIN_STATUSES.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Sub-Stage" htmlFor="si-stage">
              <NativeSelect
                id="si-stage"
                value={d.sub_stage_id}
                disabled={!!si}
                onChange={(e) => set({ sub_stage_id: e.target.value, probability: String(stageById(cfg, e.target.value)?.probability ?? 0), probability_justification: "" })}
              >
                {(si ? (cfg?.sub_stages ?? []) : stagesOf(cfg, d.main_status as MainStatus, { openOnly: true })).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          </div>
        </Section>
        {si ? <p className="-mt-3 text-xs text-slate-500">Use “Change stage” on the record to move Main Status or Sub-Stage (history is kept).</p> : null}

        <Section title="Value & forecast" note={hasLineItems ? "Estimated Value is the sum of the line items." : "A provisional value is allowed until line items are added."}>
          <div className="grid grid-cols-3 gap-2">
            <Field label={hasLineItems ? "Provisional value (unused)" : "Estimated value"} htmlFor="si-value" required={isOpportunity && !hasLineItems} error={errors.provisional_value} className="col-span-2">
              <Input id="si-value" type="number" min={0} className="h-11" value={d.provisional_value} disabled={locked} onChange={(e) => set({ provisional_value: e.target.value })} />
            </Field>
            <Field label="Currency" htmlFor="si-cur">
              <NativeSelect id="si-cur" value={d.currency} disabled={locked} onChange={(e) => set({ currency: e.target.value })}>
                {(cfg?.currencies ?? []).filter((c) => c.is_active || c.code === d.currency).map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          </div>
          <Field label="Expected close date" htmlFor="si-close" required={required.has("expected_close_date")} error={errors.expected_close_date}>
            <Input id="si-close" type="date" className="h-11" value={d.expected_close_date} disabled={locked} onChange={(e) => set({ expected_close_date: e.target.value })} />
          </Field>
          <Field label="Probability (%)" htmlFor="si-prob" error={errors.probability} hint={`Sub-Stage default ${stage?.probability ?? 0}%${canOverride ? "" : " · your role cannot override it"}`}>
            <Input id="si-prob" type="number" min={0} max={100} className="h-11" value={d.probability} disabled={locked || !canOverride} onChange={(e) => set({ probability: e.target.value })} />
          </Field>
          {overriding && !locked ? (
            <Field label="Override justification" htmlFor="si-just" required error={errors.probability_justification}>
              <Input id="si-just" className="h-11" value={d.probability_justification} onChange={(e) => set({ probability_justification: e.target.value })} />
            </Field>
          ) : null}
          <Field label="Next step" htmlFor="si-next">
            <Input id="si-next" className="h-11" value={d.next_step} disabled={locked} onChange={(e) => set({ next_step: e.target.value })} />
          </Field>
          <Field label="Next follow-up date" htmlFor="si-follow">
            <Input id="si-follow" type="date" className="h-11" value={d.next_follow_up_date} disabled={locked} onChange={(e) => set({ next_follow_up_date: e.target.value })} />
          </Field>
        </Section>

        <Section title="Qualification (BANT)" note="Progressive: unknown values are fine. An Opportunity needs a specific requirement.">
          <Field label="Need / business requirement" htmlFor="si-need" required={isOpportunity} error={errors.bant_need} className="col-span-2">
            <Textarea id="si-need" value={d.bant_need} disabled={locked} onChange={(e) => set({ bant_need: e.target.value })} />
          </Field>
          <Field label="Budget" htmlFor="si-budget">
            <Input id="si-budget" className="h-11" value={d.bant_budget} disabled={locked} onChange={(e) => set({ bant_budget: e.target.value })} />
          </Field>
          <Field label="Authority" htmlFor="si-auth">
            <Input id="si-auth" className="h-11" value={d.bant_authority} disabled={locked} onChange={(e) => set({ bant_authority: e.target.value })} />
          </Field>
          <Field label="Timeline" htmlFor="si-time">
            <Input id="si-time" className="h-11" value={d.bant_timeline} disabled={locked} onChange={(e) => set({ bant_timeline: e.target.value })} />
          </Field>
          <Field label="Qualification remarks" htmlFor="si-qrem">
            <Input id="si-qrem" className="h-11" value={d.qualification_remarks} onChange={(e) => set({ qualification_remarks: e.target.value })} />
          </Field>
        </Section>

        <Section title="Business classification">
          {lookupSelect("lead_type_id", "LEAD_TYPE", "Lead Type")}
          {lookupSelect("lead_source_id", "LEAD_SOURCE", "Lead Source")}
          {lookupSelect("business_category_id", "BUSINESS_CATEGORY", "Business Category")}
          <Field label="Geography" htmlFor="si-geo" hint="Independent of the owner's team.">
            <NativeSelect id="si-geo" value={d.geography_id} disabled={locked} onChange={(e) => set({ geography_id: e.target.value, region_id: "" })}>
              <option value="">Not set</option>
              {(structure?.geographies ?? []).filter((g) => g.is_active || g.id === d.geography_id).map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Region" htmlFor="si-region">
            <NativeSelect id="si-region" value={d.region_id} disabled={locked || !d.geography_id} onChange={(e) => set({ region_id: e.target.value })}>
              <option value="">{d.geography_id ? "Not set" : "Select a geography first"}</option>
              {regions.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </NativeSelect>
          </Field>
          {classes.map((c) => {
            const options = selectableValues(c, d.classifications, si?.classifications[c.id]);
            return (
              <Field
                key={c.id}
                label={c.name}
                htmlFor={`cls-${c.id}`}
                required={c.is_mandatory}
                error={errors[`cls:${c.id}`]}
                hint={c.id === vertical?.id && !si ? "Defaults to the account's vertical." : undefined}
              >
                <NativeSelect
                  id={`cls-${c.id}`}
                  value={d.classifications[c.id] ?? ""}
                  disabled={locked}
                  onChange={(e) => {
                    const next = { ...d.classifications, [c.id]: e.target.value };
                    // A changed parent value can invalidate dependent choices.
                    for (const dep of classes.filter((x) => x.depends_on_id === c.id)) {
                      if (next[dep.id] && !selectableValues(dep, next).some((v) => v.id === next[dep.id])) next[dep.id] = "";
                    }
                    set({ classifications: next });
                  }}
                >
                  <option value="">{c.is_mandatory ? "Select…" : "Not set"}</option>
                  {options.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            );
          })}
        </Section>

        <Section title="Contributors" note="Presales, delivery and others; contributors receive no booking credit.">
          <div className="col-span-2 space-y-2">
            {d.contributors.map((c, i) => (
              <div key={i} className="flex items-start gap-2">
                <div className="flex-1">
                  <ResourcePicker
                    value={c.user_id || null}
                    onChange={(id) => set({ contributors: d.contributors.map((x, j) => (j === i ? { ...x, user_id: id ?? "" } : x)) })}
                    initialLabel={si?.contributors.find((x) => x.user_id === c.user_id)?.user_name}
                  />
                </div>
                <NativeSelect
                  aria-label="Contribution role"
                  wrapperClassName="flex-1"
                  value={c.role_id}
                  onChange={(e) => set({ contributors: d.contributors.map((x, j) => (j === i ? { ...x, role_id: e.target.value } : x)) })}
                >
                  <option value="">Role…</option>
                  {lookupsOf(cfg, "CONTRIBUTOR_ROLE", true).filter((r) => r.is_active || r.id === c.role_id).map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.label}
                    </option>
                  ))}
                </NativeSelect>
                <Button type="button" variant="ghost" className="h-11" aria-label="Remove contributor" onClick={() => set({ contributors: d.contributors.filter((_, j) => j !== i) })}>
                  <Trash2 className="size-4" />
                </Button>
              </div>
            ))}
            {errors.contributors ? <p className="text-xs font-medium text-red-600">{errors.contributors}</p> : null}
            <Button type="button" variant="outline" size="sm" onClick={() => set({ contributors: [...d.contributors, { user_id: "", role_id: "" }] })}>
              <Plus className="size-3.5" /> Add contributor
            </Button>
          </div>
        </Section>

        <Section title="Notes">
          <Field label="Description / remarks" htmlFor="si-desc" className="col-span-2">
            <Textarea id="si-desc" value={d.description} onChange={(e) => set({ description: e.target.value })} />
          </Field>
          {si && !si.is_open ? (
            <Field label="Closure remarks" htmlFor="si-crem" className="col-span-2">
              <Textarea id="si-crem" value={d.closure_remarks} onChange={(e) => set({ closure_remarks: e.target.value })} />
            </Field>
          ) : null}
        </Section>

        <div className="border-t border-slate-100 pt-4">
          {si ? <AttachmentsPanel entityType="initiative" entityId={si.id} /> : <p className="text-sm text-slate-500">Save the initiative first to attach proposals or qualification documents.</p>}
        </div>
      </div>

      <SheetFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? <ButtonSpinner /> : null}
          {si ? "Save changes" : "Create Sales Initiative"}
        </Button>
      </SheetFooter>
    </form>
  );
}

export function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section>
      <div className="mb-3">
        <h3 className="text-sm font-bold text-slate-900">{title}</h3>
        {note ? <p className="text-xs text-slate-500">{note}</p> : null}
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-4">{children}</div>
    </section>
  );
}
