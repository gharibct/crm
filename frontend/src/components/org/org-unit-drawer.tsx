"use client";

import * as React from "react";

import { ButtonSpinner, Field } from "@/components/forms/form-primitives";
import { MultiSelectChecklist } from "@/components/forms/multi-select-checklist";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { ApiError } from "@/lib/api/client";
import { unitPathLabel, useCreateOrgUnit, useOrgUnits, useUpdateOrgUnit, type OrgUnit } from "@/lib/api/org";
import type { User } from "@/lib/api/users";
import { usePageBanner } from "@/stores/page-banner";

export type OrgDrawerState = { open: boolean; unit: OrgUnit | null; parentId?: string | null };

/** Add / edit a unit. `people` are the active users eligible as managers/members. */
export function OrgUnitDrawer({
  state,
  managers,
  members,
  onClose,
  onSaved,
}: {
  state: OrgDrawerState;
  managers: User[];
  members: User[];
  onClose: () => void;
  onSaved?: (u: OrgUnit) => void;
}) {
  return (
    <Sheet open={state.open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetContent>
        <UnitForm state={state} managers={managers} members={members} onClose={onClose} onSaved={onSaved} />
      </SheetContent>
    </Sheet>
  );
}

function descendants(units: OrgUnit[], id: string): Set<string> {
  const out = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const u of units)
      if (u.parent_id && out.has(u.parent_id) && !out.has(u.id)) {
        out.add(u.id);
        grew = true;
      }
  }
  return out;
}

function UnitForm({ state, managers, members, onClose, onSaved }: { state: OrgDrawerState; managers: User[]; members: User[]; onClose: () => void; onSaved?: (u: OrgUnit) => void }) {
  const units = useOrgUnits();
  const unit = state.unit;
  const [name, setName] = React.useState(unit?.name ?? "");
  const [code, setCode] = React.useState(unit?.code ?? "");
  const [parentId, setParentId] = React.useState(unit?.parent_id ?? state.parentId ?? "");
  const [description, setDescription] = React.useState(unit?.description ?? "");
  const [managerIds, setManagerIds] = React.useState<string[]>(unit?.manager_ids ?? []);
  const [memberIds, setMemberIds] = React.useState<string[]>(unit?.member_ids ?? []);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const create = useCreateOrgUnit();
  const update = useUpdateOrgUnit();
  const banner = usePageBanner();
  const pending = create.isPending || update.isPending;
  const all = units.data ?? [];
  // A unit cannot move under itself or its own sub-units.
  const excluded = unit ? descendants(all, unit.id) : new Set<string>();
  const parents = all.filter((u) => u.is_active && !excluded.has(u.id));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (!name.trim()) next.name = "Name is required.";
    if (!code.trim()) next.code = "Code is required.";
    setErrors(next);
    if (Object.keys(next).length) return;
    const payload = { name: name.trim(), code: code.trim(), parent_id: parentId || null, description: description || null, manager_ids: managerIds, member_ids: memberIds };
    const onError = (err: Error) => banner.showError(err instanceof ApiError ? err.message : "Could not save the unit.");
    const onSuccess = (saved: OrgUnit) => {
      banner.showSuccess(unit ? "Unit updated." : "Unit created.");
      onSaved?.(saved);
      onClose();
    };
    if (unit) update.mutate({ id: unit.id, ...payload }, { onSuccess, onError });
    else create.mutate(payload, { onSuccess, onError });
  };

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <SheetHeader>
        <SheetTitle>{unit ? `Edit ${unit.name}` : "New organizational unit"}</SheetTitle>
        <SheetDescription>Membership drives manager visibility and planning; it never limits what a salesperson may sell.</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4">
        <div className="grid grid-cols-2 gap-4">
          <Field label="Name" htmlFor="ou-name" required error={errors.name}>
            <Input id="ou-name" className="h-11" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Code" htmlFor="ou-code" required error={errors.code} hint="Unique, e.g. ME-ENT">
            <Input id="ou-code" className="h-11" value={code} onChange={(e) => setCode(e.target.value)} />
          </Field>
          <Field label="Parent unit" htmlFor="ou-parent" className="col-span-2">
            <NativeSelect id="ou-parent" value={parentId} onChange={(e) => setParentId(e.target.value)}>
              <option value="">— None (top level) —</option>
              {parents.map((u) => (
                <option key={u.id} value={u.id}>
                  {unitPathLabel(all, u.id)}
                </option>
              ))}
            </NativeSelect>
          </Field>
        </div>
        <Field label="Description" htmlFor="ou-desc">
          <Textarea id="ou-desc" value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <Field label="Managers">
          <MultiSelectChecklist options={managers.map((u) => ({ value: u.id, label: u.full_name }))} value={managerIds} onChange={setManagerIds} emptyLabel="No eligible managers." />
        </Field>
        <Field label="Members (salespeople)">
          <MultiSelectChecklist options={members.map((u) => ({ value: u.id, label: u.full_name }))} value={memberIds} onChange={setMemberIds} emptyLabel="No salespeople." />
        </Field>
      </div>
      <SheetFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? <ButtonSpinner /> : null}
          {unit ? "Save changes" : "Create unit"}
        </Button>
      </SheetFooter>
    </form>
  );
}
