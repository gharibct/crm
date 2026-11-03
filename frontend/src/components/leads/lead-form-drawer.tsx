"use client";

import * as React from "react";

import { AttachmentsPanel } from "@/components/attachments/attachments-panel";
import { EntryFields, type FieldDef, useEntryValues } from "@/components/forms/entry-form";
import { ButtonSpinner, Field } from "@/components/forms/form-primitives";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ASSIGNING_ROLES } from "@/lib/api/auth";
import { ApiError } from "@/lib/api/client";
import { lookupsOf, useConfig } from "@/lib/api/config";
import { LEAD_STATUSES, useCreateLead, useUpdateLead, type Lead, type LeadStatus } from "@/lib/api/leads";
import { usePageBanner } from "@/stores/page-banner";
import { useRole } from "@/stores/session";

export function LeadFormDrawer({ open, lead, onClose, onSaved }: { open: boolean; lead: Lead | null; onClose: () => void; onSaved?: (l: Lead) => void }) {
  return (
    <Sheet open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetContent>
        <LeadForm lead={lead} onClose={onClose} onSaved={onSaved} />
      </SheetContent>
    </Sheet>
  );
}

function LeadForm({ lead, onClose, onSaved }: { lead: Lead | null; onClose: () => void; onSaved?: (l: Lead) => void }) {
  const config = useConfig();
  const role = useRole();
  const sources = lookupsOf(config.data, "LEAD_SOURCE", true).filter((s) => s.is_active || s.id === lead?.source_id);
  // Converted is reached only through Convert, never picked here.
  const statuses = lead?.status === "Converted" ? LEAD_STATUSES : LEAD_STATUSES.filter((s) => s !== "Converted");
  const fields: FieldDef[] = [
    { key: "name", label: "Lead name", kind: "text", mandatory: true },
    { key: "company", label: "Company", kind: "text", mandatory: true },
    { key: "designation", label: "Designation", kind: "text" },
    { key: "source_id", label: "Lead source", kind: "select", choices: sources.map((s) => ({ value: s.id, label: s.label })) },
    { key: "email", label: "Email", kind: "text" },
    { key: "phone", label: "Phone", kind: "text" },
    { key: "status", label: "Qualification status", kind: "select", options: statuses },
    { key: "notes", label: "Notes", kind: "textarea" },
    { key: "remarks", label: "Remarks", kind: "textarea" },
  ];
  const { values, set } = useEntryValues({
    name: lead?.name ?? "",
    company: lead?.company ?? "",
    designation: lead?.designation ?? "",
    source_id: lead?.source_id ?? "",
    email: lead?.email ?? "",
    phone: lead?.phone ?? "",
    status: lead?.status ?? "New",
    notes: lead?.notes ?? "",
    remarks: lead?.remarks ?? "",
  });
  const [ownerId, setOwnerId] = React.useState<string | null>(lead?.owner_id ?? null);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const create = useCreateLead();
  const update = useUpdateLead();
  const banner = usePageBanner();
  const pending = create.isPending || update.isPending;
  const canAssign = !!role && ASSIGNING_ROLES.includes(role);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (!values.name?.trim()) next.name = "Name is required.";
    if (!values.company?.trim()) next.company = "Company is required.";
    setErrors(next);
    if (Object.keys(next).length) return;
    const payload = {
      name: values.name.trim(),
      company: values.company.trim(),
      designation: values.designation || null,
      source_id: values.source_id || null,
      email: values.email || null,
      phone: values.phone || null,
      notes: values.notes || null,
      remarks: values.remarks || null,
      owner_id: ownerId,
      ...(lead?.status === "Converted" ? {} : { status: values.status as LeadStatus }),
    };
    const onError = (err: Error) => banner.showError(err instanceof ApiError ? err.message : "Could not save the lead.");
    const onSuccess = (saved: Lead) => {
      banner.showSuccess(lead ? "Lead updated." : "Lead created.");
      onSaved?.(saved);
      onClose();
    };
    if (lead) update.mutate({ id: lead.id, ...payload }, { onSuccess, onError });
    else create.mutate(payload, { onSuccess, onError });
  };

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <SheetHeader>
        <SheetTitle>{lead ? `Edit ${lead.name}` : "New lead"}</SheetTitle>
        <SheetDescription>A prospect to qualify and convert into an account, contact and opportunity.</SheetDescription>
      </SheetHeader>
      <div className="flex-1 overflow-y-auto px-6 py-4">
        <EntryFields
          defs={fields}
          values={values}
          set={set}
          errors={errors}
          columns={2}
          trailingAfter="status"
          trailing={
            canAssign ? (
              <Field label="Owner" hint="Defaults to you.">
                <ResourcePicker value={ownerId} onChange={setOwnerId} roleCodes={["SALESPERSON", "SALES_MANAGER", "SALES_HEAD"]} initialLabel={lead?.owner_name} />
              </Field>
            ) : undefined
          }
        />
        <div className="mt-6 border-t border-slate-100 pt-4">
          {lead ? <AttachmentsPanel entityType="lead" entityId={lead.id} /> : <p className="text-sm text-slate-500">Save the lead first to attach files.</p>}
        </div>
      </div>
      <SheetFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? <ButtonSpinner /> : null}
          {lead ? "Save changes" : "Create lead"}
        </Button>
      </SheetFooter>
    </form>
  );
}
