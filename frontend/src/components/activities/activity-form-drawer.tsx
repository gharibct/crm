"use client";

import * as React from "react";

import { AttachmentsPanel } from "@/components/attachments/attachments-panel";
import { ContextPicker } from "@/components/forms/context-picker";
import { ButtonSpinner, Field } from "@/components/forms/form-primitives";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { ApiError } from "@/lib/api/client";
import { lookupsOf, useConfig } from "@/lib/api/config";
import { useCreateActivity, useUpdateActivity, type Activity, type ContextType } from "@/lib/api/engagement";
import { usePageBanner } from "@/stores/page-banner";

/** Local "YYYY-MM-DDTHH:mm" for <input type="datetime-local">. */
function toLocalInput(iso: string | Date): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function ActivityFormDrawer({
  open,
  activity,
  preset,
  onClose,
}: {
  open: boolean;
  activity: Activity | null;
  /** Logging from a record page fixes the context. */
  preset?: { contextType: ContextType; contextId: string; label?: string };
  onClose: () => void;
}) {
  return (
    <Sheet open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetContent>
        <ActivityForm activity={activity} preset={preset} onClose={onClose} />
      </SheetContent>
    </Sheet>
  );
}

function ActivityForm({
  activity,
  preset,
  onClose,
}: {
  activity: Activity | null;
  preset?: { contextType: ContextType; contextId: string; label?: string };
  onClose: () => void;
}) {
  const config = useConfig();
  const types = lookupsOf(config.data, "ACTIVITY_TYPE", true).filter((t) => t.is_active || t.id === activity?.type_id);
  const purposes = lookupsOf(config.data, "ACTIVITY_PURPOSE", true).filter((p) => p.is_active || p.id === activity?.purpose_id);
  const [typeId, setTypeId] = React.useState(activity?.type_id ?? "");
  const [purposeId, setPurposeId] = React.useState(activity?.purpose_id ?? "");
  const [subject, setSubject] = React.useState(activity?.subject ?? "");
  const [when, setWhen] = React.useState(toLocalInput(activity?.activity_at ?? new Date()));
  const [ctxType, setCtxType] = React.useState<ContextType | null>(activity?.context_type ?? preset?.contextType ?? "opportunity");
  const [ctxId, setCtxId] = React.useState<string | null>(activity?.context_id ?? preset?.contextId ?? null);
  const [notes, setNotes] = React.useState(activity?.notes ?? "");
  const [remarks, setRemarks] = React.useState(activity?.remarks ?? "");
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const create = useCreateActivity();
  const update = useUpdateActivity();
  const banner = usePageBanner();
  const pending = create.isPending || update.isPending;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (!typeId) next.type = "Choose the activity type.";
    if (!subject.trim()) next.subject = "Subject is required.";
    if (!when) next.when = "Date and time are required.";
    if (!ctxType || !ctxId) next.context = "Choose the record this activity is about.";
    setErrors(next);
    if (Object.keys(next).length) return;
    const payload = {
      type_id: typeId,
      purpose_id: purposeId || null,
      subject: subject.trim(),
      activity_at: new Date(when).toISOString(),
      notes: notes || null,
      remarks: remarks || null,
    };
    const onError = (err: Error) => banner.showError(err instanceof ApiError ? err.message : "Could not save the activity.");
    if (activity) {
      update.mutate({ id: activity.id, ...payload }, { onSuccess: () => (banner.showSuccess("Activity updated."), onClose()), onError });
    } else {
      create.mutate(
        { ...payload, context_type: ctxType!, context_id: ctxId! },
        { onSuccess: () => (banner.showSuccess("Activity logged."), onClose()), onError }
      );
    }
  };

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <SheetHeader>
        <SheetTitle>{activity ? "Edit activity" : "Log activity"}</SheetTitle>
        <SheetDescription>Creators can edit or delete an activity for 7 days after logging it.</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4">
        <div className="grid grid-cols-2 gap-4">
          <Field label="Type" htmlFor="act-type" required error={errors.type}>
            <NativeSelect id="act-type" value={typeId} onChange={(e) => setTypeId(e.target.value)}>
              <option value="">Select…</option>
              {types.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Purpose" htmlFor="act-purpose">
            <NativeSelect id="act-purpose" value={purposeId} onChange={(e) => setPurposeId(e.target.value)}>
              <option value="">Not set</option>
              {purposes.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Subject" htmlFor="act-subject" required error={errors.subject} className="col-span-2">
            <Input id="act-subject" className="h-11" value={subject} onChange={(e) => setSubject(e.target.value)} />
          </Field>
          <Field label="Date & time" htmlFor="act-when" required error={errors.when}>
            <Input id="act-when" type="datetime-local" className="h-11" value={when} onChange={(e) => setWhen(e.target.value)} />
          </Field>
        </div>
        <Field label="Related to (primary context)" required error={errors.context}>
          <ContextPicker
            contextType={ctxType}
            contextId={ctxId}
            onChange={(t, id) => {
              setCtxType(t);
              setCtxId(id);
            }}
            locked={!!activity || !!preset}
            initialLabel={activity?.context_label ?? preset?.label}
          />
        </Field>
        <Field label="Notes" htmlFor="act-notes">
          <Textarea id="act-notes" rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <Field label="Remarks" htmlFor="act-remarks">
          <Textarea id="act-remarks" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
        </Field>
        <div className="border-t border-slate-100 pt-4">
          {activity ? (
            <AttachmentsPanel entityType="activity" entityId={activity.id} readOnly={!activity.can_edit} />
          ) : (
            <p className="text-sm text-slate-500">Save the activity first to attach files.</p>
          )}
        </div>
      </div>
      <SheetFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? <ButtonSpinner /> : null}
          {activity ? "Save changes" : "Log activity"}
        </Button>
      </SheetFooter>
    </form>
  );
}
