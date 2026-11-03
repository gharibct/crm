"use client";

import * as React from "react";
import { ListPlus } from "lucide-react";

import { AttachmentsPanel } from "@/components/attachments/attachments-panel";
import { AccountCombo } from "@/components/forms/account-combo";
import { ButtonSpinner, Field, Segmented } from "@/components/forms/form-primitives";
import { InitiativeCombo } from "@/components/forms/initiative-combo";
import { MultiSelectChecklist } from "@/components/forms/multi-select-checklist";
import { Section } from "@/components/forms/form-section";
import { TaskFormDrawer } from "@/components/tasks/task-form-drawer";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { fetchInitiative } from "@/lib/api/initiatives";
import { useContacts } from "@/lib/api/accounts";
import { ApiError } from "@/lib/api/client";
import { lookupsOf, useConfig } from "@/lib/api/config";
import { useCreateActivity, useUpdateActivity, type Activity, type ContextType } from "@/lib/api/engagement";
import { usePageBanner } from "@/stores/page-banner";

// `type_id` pre-selects the activity type (Log activity split button); `contact_ids` the
// contacts (Log activity on a buying-committee card).
export type ActivityPreset = { context_type: ContextType; account_id?: string; account_name?: string; initiative_id?: string; initiative_label?: string; type_id?: string; contact_ids?: string[] };

function localNow(): string {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}

function toLocalInput(iso: string): string {
  const d = new Date(iso);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}

export function ActivityFormDrawer({ open, activity, preset, onClose }: { open: boolean; activity: Activity | null; preset?: ActivityPreset; onClose: () => void }) {
  return (
    <Sheet open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetContent className="lg:w-[46%]">
        {open ? <ActivityForm key={activity?.id ?? "new"} activity={activity} preset={preset} onClose={onClose} /> : null}
      </SheetContent>
    </Sheet>
  );
}

function ActivityForm({ activity, preset, onClose }: { activity: Activity | null; preset?: ActivityPreset; onClose: () => void }) {
  const cfg = useConfig().data;
  const banner = usePageBanner();
  const create = useCreateActivity();
  const update = useUpdateActivity();
  const [saved, setSaved] = React.useState<Activity | null>(activity);
  const [taskOpen, setTaskOpen] = React.useState(false);
  const [contextType, setContextType] = React.useState<ContextType>(activity?.context_type ?? preset?.context_type ?? "account");
  const [accountId, setAccountId] = React.useState<string | null>(activity?.account_id ?? preset?.account_id ?? null);
  const [initiativeId, setInitiativeId] = React.useState<string | null>(activity?.initiative_id ?? preset?.initiative_id ?? null);
  const [d, setD] = React.useState({
    type_id: activity?.type_id ?? preset?.type_id ?? "",
    purpose_id: activity?.purpose_id ?? "",
    subject: activity?.subject ?? "",
    activity_at: activity ? toLocalInput(activity.activity_at) : localNow(),
    notes: activity?.notes ?? "",
    follow_up_required: activity?.follow_up_required ?? false,
    contact_ids: activity?.contacts.map((c) => c.id) ?? preset?.contact_ids ?? [],
  });
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const contacts = useContacts({ account_id: accountId ?? "" }, 0, 200);
  const locked = !!activity && !activity.can_edit;
  const pending = create.isPending || update.isPending;
  const set = (patch: Partial<typeof d>) => setD((x) => ({ ...x, ...patch }));

  // An initiative context derives its account (and so the selectable contacts).
  const pickInitiative = async (id: string | null) => {
    setInitiativeId(id);
    if (id) setAccountId((await fetchInitiative(id)).account_id);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!d.type_id) errs.type_id = "Select the activity type.";
    if (!d.subject.trim()) errs.subject = "Subject is required.";
    if (contextType === "account" && !accountId) errs.context = "Select the account.";
    if (contextType === "initiative" && !initiativeId) errs.context = "Select the Sales Initiative.";
    setErrors(errs);
    if (Object.keys(errs).length) return banner.showError("Please fix the highlighted fields.");
    const onError = (err: Error) => banner.showError(err instanceof ApiError ? err.message : "Could not save the activity.");
    const body = {
      type_id: d.type_id, purpose_id: d.purpose_id || null, subject: d.subject.trim(), activity_at: new Date(d.activity_at).toISOString(),
      contact_ids: d.contact_ids, notes: d.notes || null, follow_up_required: d.follow_up_required,
    };
    if (saved) {
      update.mutate({ id: saved.id, ...body }, { onSuccess: () => { banner.showSuccess(`${saved.code} updated.`); onClose(); }, onError });
    } else {
      create.mutate(
        { ...body, context_type: contextType, account_id: contextType === "account" ? accountId : null, initiative_id: contextType === "initiative" ? initiativeId : null },
        {
          onSuccess: (a) => {
            banner.showSuccess(`${a.code} logged.${d.follow_up_required ? " Add the follow-up tasks below." : ""}`);
            if (d.follow_up_required) setSaved(a);
            else onClose();
          },
          onError,
        }
      );
    }
  };

  const contactOptions = (contacts.data?.items ?? [])
    .filter((c) => c.status === "Active" || d.contact_ids.includes(c.id))
    .map((c) => ({ value: c.id, label: `${c.full_name}${c.designation ? ` · ${c.designation}` : ""}` }));

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <SheetHeader>
        <SheetTitle>{saved ? `Activity ${saved.code}` : "Log activity"}</SheetTitle>
        <SheetDescription>
          {locked
            ? "Activities can be changed by their creator within 7 days of logging; this one is read-only."
            : "One primary context: an Account, or a Sales Initiative (its account is linked automatically)."}
        </SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-6 overflow-y-auto px-6 py-4">
        <Section title="Context">
          <Field label="Primary context" className="col-span-2" error={errors.context}>
            <Segmented<ContextType>
              options={[{ value: "account", label: "Account" }, { value: "initiative", label: "Sales Initiative" }]}
              value={contextType}
              disabled={!!saved || !!preset}
              onChange={(v) => setContextType(v)}
            />
          </Field>
          {contextType === "initiative" ? (
            <Field label="Sales Initiative" required className="col-span-2">
              <InitiativeCombo value={initiativeId} onChange={pickInitiative} disabled={!!saved || !!preset?.initiative_id} initialLabel={saved?.initiative_label ?? preset?.initiative_label} />
            </Field>
          ) : (
            <Field label="Account" required className="col-span-2" hint="Approved accounts only.">
              <AccountCombo value={accountId} onChange={setAccountId} disabled={!!saved || !!preset?.account_id} initialLabel={saved?.account_name ?? preset?.account_name} />
            </Field>
          )}
        </Section>
        <Section title="Interaction">
          <Field label="Activity Type" htmlFor="act-type" required error={errors.type_id}>
            <NativeSelect id="act-type" value={d.type_id} disabled={locked} onChange={(e) => set({ type_id: e.target.value })}>
              <option value="">Select…</option>
              {lookupsOf(cfg, "ACTIVITY_TYPE", true).filter((l) => l.is_active || l.id === d.type_id).map((l) => (
                <option key={l.id} value={l.id}>{l.label}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Activity Purpose" htmlFor="act-purpose">
            <NativeSelect id="act-purpose" value={d.purpose_id} disabled={locked} onChange={(e) => set({ purpose_id: e.target.value })}>
              <option value="">Not set</option>
              {lookupsOf(cfg, "ACTIVITY_PURPOSE", true).filter((l) => l.is_active || l.id === d.purpose_id).map((l) => (
                <option key={l.id} value={l.id}>{l.label}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Subject" htmlFor="act-subject" required error={errors.subject} className="col-span-2">
            <Input id="act-subject" className="h-11" value={d.subject} disabled={locked} onChange={(e) => set({ subject: e.target.value })} />
          </Field>
          <Field label="Activity date" htmlFor="act-at" hint="The actual date of the interaction.">
            <Input id="act-at" type="datetime-local" className="h-11" value={d.activity_at} disabled={locked} onChange={(e) => set({ activity_at: e.target.value })} />
          </Field>
          <Field label="Follow-up required">
            <label className="flex h-11 items-center gap-2 text-sm">
              <Checkbox checked={d.follow_up_required} disabled={locked} onCheckedChange={(v) => set({ follow_up_required: v === true })} /> Create follow-up tasks
            </label>
          </Field>
          <Field label="Related contacts" className="col-span-2" hint="Optional; contacts of the activity's account.">
            <MultiSelectChecklist options={contactOptions} value={d.contact_ids} onChange={(ids) => set({ contact_ids: ids })} disabled={locked} emptyLabel={accountId ? "No active contacts for this account." : "Select the context first."} />
          </Field>
          <Field label="Notes" htmlFor="act-notes" className="col-span-2">
            <Textarea id="act-notes" rows={6} value={d.notes} disabled={locked} onChange={(e) => set({ notes: e.target.value })} />
          </Field>
        </Section>
        {saved ? (
          <div className="space-y-4 border-t border-slate-100 pt-4">
            <Button type="button" variant="outline" onClick={() => setTaskOpen(true)}>
              <ListPlus className="size-4" /> Create follow-up task
            </Button>
            <AttachmentsPanel entityType="activity" entityId={saved.id} readOnly={locked} />
          </div>
        ) : (
          <p className="text-sm text-slate-500">Save the activity first to attach files or create follow-up tasks.</p>
        )}
      </div>
      <SheetFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
          {saved && !activity ? "Done" : "Cancel"}
        </Button>
        {!locked ? (
          <Button type="submit" disabled={pending}>
            {pending ? <ButtonSpinner /> : null}
            {saved ? "Save changes" : "Log activity"}
          </Button>
        ) : null}
      </SheetFooter>
      {saved ? (
        <TaskFormDrawer
          open={taskOpen}
          task={null}
          preset={{ source_activity_id: saved.id, source_label: `${saved.code} · ${saved.subject}`, account_id: saved.account_id, initiative_id: saved.initiative_id ?? undefined }}
          onClose={() => setTaskOpen(false)}
        />
      ) : null}
    </form>
  );
}
