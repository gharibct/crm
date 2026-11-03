"use client";

import * as React from "react";

import { ButtonSpinner, Field } from "@/components/forms/form-primitives";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { ApiError } from "@/lib/api/client";
import { activeDimensions, fyQuarters, useConfig } from "@/lib/api/config";
import { unitOptions, useOrgUnits } from "@/lib/api/org";
import { useCreateTarget, useUpdateTarget, type Target, type TargetStatus } from "@/lib/api/targets";
import { planningUnit } from "@/lib/money";
import { usePageBanner } from "@/stores/page-banner";

export type TargetDrawerState = { open: boolean; target: Target | null; copy?: boolean };

export function TargetFormDrawer({ state, fyId, onClose, onSaved }: { state: TargetDrawerState; fyId: string; onClose: () => void; onSaved?: (t: Target) => void }) {
  return (
    <Sheet open={state.open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetContent>
        <TargetForm target={state.target} copy={!!state.copy} fyId={fyId} onClose={onClose} onSaved={onSaved} />
      </SheetContent>
    </Sheet>
  );
}

function TargetForm({ target, copy, fyId, onClose, onSaved }: { target: Target | null; copy: boolean; fyId: string; onClose: () => void; onSaved?: (t: Target) => void }) {
  const config = useConfig();
  const units = useOrgUnits();
  const cfg = config.data;
  const unit = planningUnit(cfg?.settings.base_currency ?? "INR");
  const toUnit = (v: number) => String(Math.round((v / unit.factor) * 10000) / 10000);
  const editing = target && !copy ? target : null;

  const [name, setName] = React.useState(target ? (copy ? `${target.name} (copy)` : target.name) : "");
  const [fy, setFy] = React.useState(target?.fy_id ?? fyId);
  const [status, setStatus] = React.useState<TargetStatus>(target && !copy ? target.status : "Draft");
  const [annual, setAnnual] = React.useState(target ? toUnit(target.annual) : "");
  const [quarters, setQuarters] = React.useState<string[]>(target ? target.quarters.map(toUnit) : ["", "", "", ""]);
  const [orgUnitId, setOrgUnitId] = React.useState(target?.org_unit_id ?? "");
  const [subUnits, setSubUnits] = React.useState(target?.include_sub_units ?? true);
  const [salespersonId, setSalespersonId] = React.useState<string | null>(target?.salesperson_id ?? null);
  const [dims, setDims] = React.useState<Record<string, string>>(target ? { ...target.dimensions } : {});
  const [notes, setNotes] = React.useState(target?.notes ?? "");
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const create = useCreateTarget();
  const update = useUpdateTarget();
  const banner = usePageBanner();
  const pending = create.isPending || update.isPending;

  const annualN = Number(annual) || 0;
  const qSum = quarters.reduce((t, q) => t + (Number(q) || 0), 0);
  const diff = annualN - qSum;
  const fyRow = cfg?.financial_years.find((f) => f.id === fy);
  const qLabels = fyRow ? fyQuarters(fyRow).map((q) => q.label) : ["Q1", "Q2", "Q3", "Q4"];

  const spread = () => {
    const each = Math.round((annualN / 4) * 10000) / 10000;
    setQuarters([each, each, each, Math.round((annualN - each * 3) * 10000) / 10000].map(String));
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (!name.trim()) next.name = "Target name is required.";
    if (!(annualN > 0)) next.annual = "Annual target must be greater than zero.";
    if (quarters.some((q) => q === "" || Number(q) < 0 || Number.isNaN(Number(q)))) next.quarters = "Enter a non-negative amount for each quarter.";
    else if (Math.abs(diff) > 0.00005) next.quarters = `Quarters add up to ${qSum.toFixed(2)} ${unit.label}, not ${annualN.toFixed(2)} ${unit.label} (difference ${diff.toFixed(2)}).`;
    setErrors(next);
    if (Object.keys(next).length) return;
    const payload = {
      name: name.trim(),
      fy_id: fy,
      status,
      annual: annualN * unit.factor,
      quarters: quarters.map((q) => Number(q) * unit.factor),
      org_unit_id: orgUnitId || null,
      include_sub_units: subUnits,
      salesperson_id: salespersonId,
      dimensions: Object.fromEntries(activeDimensions(cfg).map((d) => [d.id, dims[d.id] || null])),
      notes: notes || null,
    };
    const onError = (err: Error) => banner.showError(err instanceof ApiError ? err.message : "Could not save the target.");
    const onSuccess = (saved: Target) => {
      banner.showSuccess(editing ? "Target updated." : "Target created.");
      onSaved?.(saved);
      onClose();
    };
    if (editing) update.mutate({ id: editing.id, ...payload }, { onSuccess, onError });
    else create.mutate(payload, { onSuccess, onError });
  };

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <SheetHeader>
        <SheetTitle>{editing ? "Edit target" : copy ? "Copy target" : "New target"}</SheetTitle>
        <SheetDescription>
          A target can use any combination of org unit, salesperson and dimensions; leave them empty for the entire company. Amounts in {unit.label}.
        </SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4">
        <Field label="Target name" htmlFor="tg-name" required error={errors.name}>
          <Input id="tg-name" className="h-11" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Middle East Banking Digital FY26-27" />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Financial year" htmlFor="tg-fy">
            <NativeSelect id="tg-fy" value={fy} onChange={(e) => setFy(e.target.value)}>
              {(cfg?.financial_years ?? []).map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Status" htmlFor="tg-status" hint="Only published targets appear on the dashboard.">
            <NativeSelect id="tg-status" value={status} onChange={(e) => setStatus(e.target.value as TargetStatus)}>
              <option>Draft</option>
              <option>Published</option>
            </NativeSelect>
          </Field>
        </div>

        <section className="rounded-lg border border-slate-200 p-4">
          <h3 className="mb-3 text-sm font-bold text-slate-900">Scope</h3>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Org unit" htmlFor="tg-unit">
              <NativeSelect id="tg-unit" value={orgUnitId} onChange={(e) => setOrgUnitId(e.target.value)}>
                <option value="">Any unit</option>
                {unitOptions(units.data, true).map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Salesperson">
              <ResourcePicker value={salespersonId} onChange={setSalespersonId} roleCodes={["SALESPERSON", "SALES_MANAGER", "SALES_HEAD"]} placeholder="Anyone" activeOnly={false} />
            </Field>
            {orgUnitId ? (
              <label className="col-span-2 flex items-center gap-2 text-sm text-slate-700">
                <Checkbox checked={subUnits} onCheckedChange={(v) => setSubUnits(v === true)} /> Include sub-units
              </label>
            ) : null}
            {activeDimensions(cfg).map((d) => (
              <Field key={d.id} label={d.name} htmlFor={`tg-dim-${d.id}`}>
                <NativeSelect id={`tg-dim-${d.id}`} value={dims[d.id] ?? ""} onChange={(e) => setDims({ ...dims, [d.id]: e.target.value })}>
                  <option value="">Any</option>
                  {d.values
                    .filter((v) => v.is_active || v.id === dims[d.id])
                    .map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label}
                      </option>
                    ))}
                </NativeSelect>
              </Field>
            ))}
          </div>
        </section>

        <section className="rounded-lg border border-slate-200 p-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">Amounts ({unit.label})</h3>
            <Button type="button" variant="outline" size="sm" onClick={spread} disabled={!(annualN > 0)}>
              Spread evenly
            </Button>
          </div>
          <Field label="Annual target" htmlFor="tg-annual" required error={errors.annual}>
            <Input id="tg-annual" type="number" step="0.01" min={0} className="h-11" value={annual} onChange={(e) => setAnnual(e.target.value)} />
          </Field>
          <div className="mt-3 grid grid-cols-4 gap-2">
            {quarters.map((q, i) => (
              <Field key={i} label={qLabels[i]?.split(" ")[0] ?? `Q${i + 1}`} htmlFor={`tg-q${i}`}>
                <Input
                  id={`tg-q${i}`}
                  type="number"
                  step="0.01"
                  min={0}
                  className="h-11"
                  value={q}
                  onChange={(e) => setQuarters(quarters.map((x, j) => (j === i ? e.target.value : x)))}
                />
              </Field>
            ))}
          </div>
          <p className={Math.abs(diff) > 0.00005 && annualN > 0 ? "mt-2 text-xs font-semibold text-amber-700" : "mt-2 text-xs text-emerald-700"}>
            Allocated {qSum.toFixed(2)} of {annualN.toFixed(2)} {unit.label}
            {Math.abs(diff) > 0.00005 && annualN > 0 ? ` · ${diff > 0 ? "unallocated" : "over by"} ${Math.abs(diff).toFixed(2)}` : " · balanced"}
          </p>
          {errors.quarters ? <p className="mt-1 text-xs font-medium text-red-600">{errors.quarters}</p> : null}
        </section>

        <Field label="Notes" htmlFor="tg-notes">
          <Textarea id="tg-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </div>
      <SheetFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? <ButtonSpinner /> : null}
          {editing ? "Save changes" : "Create target"}
        </Button>
      </SheetFooter>
    </form>
  );
}
