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
import { activeDimensions, lookupsOf, stageById, useConfig, type ConfigBundle } from "@/lib/api/config";
import {
  useCreateOpportunity,
  useUpdateOpportunity,
  type Contributor,
  type Opportunity,
  type OpportunityPayload,
} from "@/lib/api/opportunities";
import { unitOptions, useOrgUnits } from "@/lib/api/org";
import { usePageBanner } from "@/stores/page-banner";
import { useRole, useSession } from "@/stores/session";

export type OpportunityPreset = {
  account_id?: string;
  name?: string;
  lead_id?: string;
  sales_interest_id?: string;
};

const SELLER_ROLES = ["SALESPERSON", "SALES_MANAGER", "SALES_HEAD"] as const;

/** Right-drawer create/edit form. `opp === null` means create. */
export function OpportunityFormDrawer({
  open,
  opp,
  preset,
  onClose,
  onSaved,
}: {
  open: boolean;
  opp: Opportunity | null;
  preset?: OpportunityPreset;
  onClose: () => void;
  onSaved?: (opp: Opportunity) => void;
}) {
  const config = useConfig();
  return (
    <Sheet open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetContent className="lg:w-[52%]">
        {/* The draft seeds from configuration (stages, base currency), so wait for it. */}
        {config.data ? (
          <OpportunityForm opp={opp} preset={preset} onClose={onClose} onSaved={onSaved} />
        ) : (
          <SheetHeader>
            <SheetTitle>Loading…</SheetTitle>
          </SheetHeader>
        )}
      </SheetContent>
    </Sheet>
  );
}

type Draft = {
  name: string;
  account_id: string | null;
  owner_id: string | null;
  org_unit_id: string;
  value: string;
  currency: string;
  stage_id: string;
  expected_close_date: string;
  probability: string;
  probability_justification: string;
  dimensions: Record<string, string>;
  contributors: Contributor[];
  description: string;
  remarks: string;
};

function initialDraft(cfg: ConfigBundle | undefined, opp: Opportunity | null, preset: OpportunityPreset | undefined, userId: string | undefined): Draft {
  if (opp) {
    return {
      name: opp.name,
      account_id: opp.account_id,
      owner_id: opp.owner_id,
      org_unit_id: opp.org_unit_id,
      value: String(opp.value),
      currency: opp.currency,
      stage_id: opp.stage_id,
      expected_close_date: opp.expected_close_date ?? "",
      probability: String(opp.probability),
      probability_justification: opp.probability_justification ?? "",
      dimensions: { ...opp.dimensions },
      contributors: opp.contributors.map((c) => ({ user_id: c.user_id, role: c.role })),
      description: opp.description ?? "",
      remarks: opp.remarks ?? "",
    };
  }
  const firstOpen = cfg?.stages.find((s) => s.stage_type === "open" && s.is_active);
  return {
    name: preset?.name ?? "",
    account_id: preset?.account_id ?? null,
    owner_id: userId ?? null,
    org_unit_id: "",
    value: "",
    currency: cfg?.settings.base_currency ?? "INR",
    stage_id: firstOpen?.id ?? "",
    expected_close_date: "",
    probability: String(firstOpen?.probability ?? 0),
    probability_justification: "",
    dimensions: {},
    contributors: [],
    description: "",
    remarks: "",
  };
}

function OpportunityForm({
  opp,
  preset,
  onClose,
  onSaved,
}: {
  opp: Opportunity | null;
  preset?: OpportunityPreset;
  onClose: () => void;
  onSaved?: (opp: Opportunity) => void;
}) {
  const config = useConfig();
  const units = useOrgUnits();
  const user = useSession((s) => s.user);
  const role = useRole();
  const cfg = config.data;
  const [d, setD] = React.useState<Draft>(() => initialDraft(cfg, opp, preset, user?.id));
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const create = useCreateOpportunity();
  const update = useUpdateOpportunity();
  const banner = usePageBanner();
  const pending = create.isPending || update.isPending;
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));

  const locked = !!opp && opp.stage_type !== "open";
  const stage = stageById(cfg, d.stage_id);
  const requiredFrom = stageById(cfg, cfg?.settings.close_date_required_from_stage_id);
  const closeDateRequired = !!stage && !!requiredFrom && stage.stage_type === "open" && stage.sort_order >= requiredFrom.sort_order;
  const canOverride = !!role && !!cfg?.settings.probability_override_roles.includes(role);
  const canAssign = !!role && ASSIGNING_ROLES.includes(role);
  const overriding = stage ? Number(d.probability) !== stage.probability : false;
  const dims = activeDimensions(cfg);
  const contributorRoles = lookupsOf(cfg, "CONTRIBUTOR_ROLE");

  const validate = (): boolean => {
    const e: Record<string, string> = {};
    if (!d.name.trim()) e.name = "Opportunity name is required.";
    if (!d.account_id) e.account_id = "Account is required.";
    if (!d.org_unit_id) e.org_unit_id = "Organizational unit is required.";
    if (!(Number(d.value) > 0)) e.value = "Enter a positive amount.";
    if (closeDateRequired && !d.expected_close_date) e.expected_close_date = `Mandatory from ${requiredFrom?.name} onwards.`;
    const p = Number(d.probability);
    if (!(p >= 0 && p <= 100)) e.probability = "Must be between 0 and 100.";
    if (overriding && !locked && !d.probability_justification.trim()) e.probability_justification = "Required when overriding the stage default.";
    for (const dim of dims) if (dim.is_mandatory && !d.dimensions[dim.id]) e[`dim:${dim.id}`] = `${dim.name} is required.`;
    d.contributors.forEach((c, i) => {
      if (!c.user_id || !c.role) e[`contrib:${i}`] = "Select a person and a role.";
    });
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const submit = (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!validate()) {
      banner.showError("Please fix the highlighted fields.");
      return;
    }
    const onError = (err: Error) => banner.showError(err instanceof ApiError ? err.message : "Could not save the opportunity.");
    const done = (saved: Opportunity, message: string) => {
      banner.showSuccess(message);
      onSaved?.(saved);
      onClose();
    };
    if (locked && opp) {
      update.mutate(
        { id: opp.id, description: d.description || null, remarks: d.remarks || null, contributors: d.contributors },
        { onSuccess: (saved) => done(saved, `${saved.code} updated.`), onError }
      );
      return;
    }
    const payload: OpportunityPayload = {
      name: d.name.trim(),
      account_id: d.account_id!,
      owner_id: d.owner_id,
      org_unit_id: d.org_unit_id,
      value: Number(d.value),
      currency: d.currency,
      expected_close_date: d.expected_close_date || null,
      probability: Number(d.probability),
      probability_justification: overriding ? d.probability_justification.trim() : null,
      dimensions: Object.fromEntries(dims.map((dim) => [dim.id, d.dimensions[dim.id] || null])),
      contributors: d.contributors,
      description: d.description || null,
      remarks: d.remarks || null,
    };
    if (opp) {
      update.mutate({ id: opp.id, ...payload }, { onSuccess: (saved) => done(saved, `${saved.code} updated.`), onError });
    } else {
      create.mutate(
        { ...payload, stage_id: d.stage_id, lead_id: preset?.lead_id ?? null, sales_interest_id: preset?.sales_interest_id ?? null },
        { onSuccess: (saved) => done(saved, `${saved.code} created.`), onError }
      );
    }
  };

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <SheetHeader>
        <SheetTitle>{opp ? `Edit ${opp.code}` : "New opportunity"}</SheetTitle>
        <SheetDescription>{opp ? opp.name : "Fields marked * are required."}</SheetDescription>
      </SheetHeader>

      <div className="flex-1 space-y-6 overflow-y-auto px-6 py-4">
        {locked ? (
          <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
            This opportunity is closed. Commercial fields and dimensions are locked; only description, remarks,
            contributors and attachments can be changed.
          </p>
        ) : null}

        <Section title="Deal basics">
          <Field label="Opportunity name" htmlFor="opp-name" required error={errors.name} className="col-span-2">
            <Input id="opp-name" className="h-11" value={d.name} disabled={locked} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. ABC Bank – GenAI Customer Service Assistant" />
          </Field>
          <Field label="Account" required error={errors.account_id}>
            <AccountCombo value={d.account_id} onChange={(id) => set({ account_id: id })} disabled={locked || !!opp?.sales_interest_id} initialLabel={opp?.account_name} />
          </Field>
          <Field label="Primary owner" required hint={canAssign ? "Owners can sell in any geography or vertical." : "Only managers can assign deals to others."}>
            <ResourcePicker value={d.owner_id} onChange={(id) => set({ owner_id: id })} roleCodes={SELLER_ROLES} disabled={locked || !canAssign} initialLabel={opp?.owner_name} />
          </Field>
          <Field label="Assigned sales org unit" htmlFor="opp-unit" required error={errors.org_unit_id} hint="Any unit, regardless of the owner's membership.">
            <NativeSelect id="opp-unit" value={d.org_unit_id} disabled={locked} onChange={(e) => set({ org_unit_id: e.target.value })}>
              <option value="">Select unit…</option>
              {unitOptions(units.data, !!opp).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <div className="grid grid-cols-3 gap-2">
            <Field label="Value" htmlFor="opp-value" required error={errors.value} className="col-span-2">
              <Input id="opp-value" type="number" min={0} className="h-11" value={d.value} disabled={locked} onChange={(e) => set({ value: e.target.value })} />
            </Field>
            <Field label="Currency" htmlFor="opp-cur">
              <NativeSelect id="opp-cur" value={d.currency} disabled={locked} onChange={(e) => set({ currency: e.target.value })}>
                {(cfg?.currencies ?? []).filter((c) => c.is_active || c.code === d.currency).map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          </div>
        </Section>

        <Section title="Stage & forecast">
          <Field label="Sales stage" htmlFor="opp-stage" hint={opp ? "Use “Change stage” on the deal to move stages (keeps history)." : "New deals start in an open stage."}>
            <NativeSelect
              id="opp-stage"
              value={d.stage_id}
              disabled={!!opp}
              onChange={(e) => set({ stage_id: e.target.value, probability: String(stageById(cfg, e.target.value)?.probability ?? 0), probability_justification: "" })}
            >
              {(cfg?.stages ?? [])
                .filter((s) => (opp ? true : s.stage_type === "open" && s.is_active))
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.probability}%)
                  </option>
                ))}
            </NativeSelect>
          </Field>
          <Field
            label="Expected close date"
            htmlFor="opp-close"
            required={closeDateRequired}
            error={errors.expected_close_date}
            hint={!closeDateRequired && requiredFrom ? `Optional until ${requiredFrom.name}.` : undefined}
          >
            <Input id="opp-close" type="date" className="h-11" value={d.expected_close_date} disabled={locked} onChange={(e) => set({ expected_close_date: e.target.value })} />
          </Field>
          <Field
            label="Win probability (%)"
            htmlFor="opp-prob"
            error={errors.probability}
            hint={`Stage default ${stage?.probability ?? 0}%${canOverride ? "" : " · your role cannot override it"}`}
          >
            <Input id="opp-prob" type="number" min={0} max={100} className="h-11" value={d.probability} disabled={locked || !canOverride} onChange={(e) => set({ probability: e.target.value })} />
          </Field>
          {overriding && !locked ? (
            <Field label="Override justification" htmlFor="opp-just" required error={errors.probability_justification}>
              <Input id="opp-just" className="h-11" value={d.probability_justification} onChange={(e) => set({ probability_justification: e.target.value })} placeholder="Why does this deal differ from the stage default?" />
            </Field>
          ) : null}
        </Section>

        <Section title="Business dimensions" note="Independent of the owner's org unit">
          {dims.map((dim) => (
            <Field key={dim.id} label={dim.name} htmlFor={`dim-${dim.id}`} required={dim.is_mandatory} error={errors[`dim:${dim.id}`]}>
              <NativeSelect
                id={`dim-${dim.id}`}
                value={d.dimensions[dim.id] ?? ""}
                disabled={locked}
                onChange={(e) => set({ dimensions: { ...d.dimensions, [dim.id]: e.target.value } })}
              >
                <option value="">{dim.is_mandatory ? "Select…" : "Not set"}</option>
                {dim.values
                  .filter((v) => v.is_active || v.id === d.dimensions[dim.id])
                  .map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
              </NativeSelect>
            </Field>
          ))}
          {dims.length === 0 ? <p className="col-span-2 text-sm text-slate-500">No active dimensions configured.</p> : null}
        </Section>

        <Section title="Contributors" note="Presales, delivery and other team members">
          <div className="col-span-2 space-y-2">
            {d.contributors.map((c, i) => (
              <div key={i} className="flex items-start gap-2">
                <div className="flex-1">
                  <ResourcePicker
                    value={c.user_id || null}
                    onChange={(id) => set({ contributors: d.contributors.map((x, j) => (j === i ? { ...x, user_id: id ?? "" } : x)) })}
                    initialLabel={opp?.contributors.find((x) => x.user_id === c.user_id)?.user_name}
                  />
                </div>
                <NativeSelect
                  aria-label="Contributor role"
                  wrapperClassName="flex-1"
                  value={c.role}
                  onChange={(e) => set({ contributors: d.contributors.map((x, j) => (j === i ? { ...x, role: e.target.value } : x)) })}
                >
                  <option value="">Role…</option>
                  {contributorRoles.map((r) => (
                    <option key={r.id} value={r.label}>
                      {r.label}
                    </option>
                  ))}
                </NativeSelect>
                <Button type="button" variant="ghost" className="h-11" aria-label="Remove contributor" onClick={() => set({ contributors: d.contributors.filter((_, j) => j !== i) })}>
                  <Trash2 className="size-4" />
                </Button>
                {errors[`contrib:${i}`] ? <span className="sr-only">{errors[`contrib:${i}`]}</span> : null}
              </div>
            ))}
            {Object.keys(errors).some((k) => k.startsWith("contrib:")) ? (
              <p className="text-xs font-medium text-red-600">Select a person and a role for every contributor.</p>
            ) : null}
            <Button type="button" variant="outline" size="sm" onClick={() => set({ contributors: [...d.contributors, { user_id: "", role: "" }] })}>
              <Plus className="size-3.5" /> Add contributor
            </Button>
          </div>
        </Section>

        <Section title="Notes">
          <Field label="Description" htmlFor="opp-desc" className="col-span-2">
            <Textarea id="opp-desc" value={d.description} onChange={(e) => set({ description: e.target.value })} />
          </Field>
          <Field label="Remarks" htmlFor="opp-remarks" className="col-span-2">
            <Textarea id="opp-remarks" value={d.remarks} onChange={(e) => set({ remarks: e.target.value })} />
          </Field>
        </Section>

        <div className="border-t border-slate-100 pt-4">
          {opp ? <AttachmentsPanel entityType="opportunity" entityId={opp.id} /> : <p className="text-sm text-slate-500">Save the opportunity first to attach proposals or SOWs.</p>}
        </div>
      </div>

      <SheetFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? <ButtonSpinner /> : null}
          {opp ? "Save changes" : "Create opportunity"}
        </Button>
      </SheetFooter>
    </form>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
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
