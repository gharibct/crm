"use client";

import * as React from "react";
import { ListPlus, Plus, Trash2 } from "lucide-react";

import { ContactFormDrawer } from "@/components/accounts/contact-form-drawer";
import { AttachmentsPanel } from "@/components/attachments/attachments-panel";
import { AccountCombo } from "@/components/forms/account-combo";
import { ChoiceChips } from "@/components/forms/choice-chips";
import { ConfirmationDialog } from "@/components/forms/confirmation-dialog";
import { ButtonSpinner, Field, Segmented } from "@/components/forms/form-primitives";
import { GatedButton } from "@/components/forms/gated-button";
import { InitiativeCombo } from "@/components/forms/initiative-combo";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { MainStatusBadge } from "@/components/shared/stage-badges";
import { DuePresets, TaskTemplateChips, UsualAssigneeHint } from "@/components/tasks/task-form-parts";
import { TaskFormDrawer } from "@/components/tasks/task-form-drawer";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { useAccount, useContacts } from "@/lib/api/accounts";
import { ApiError } from "@/lib/api/client";
import { lookupLabel, lookupsOf, stageById, useConfig } from "@/lib/api/config";
import { useCreateActivity, useDeleteActivity, useUpdateActivity, type Activity, type ActivityPayload, type ContextType } from "@/lib/api/engagement";
import { useInitiative, type Initiative } from "@/lib/api/initiatives";
import { formatDayMonYear, isoDaysFromToday } from "@/lib/format-date";
import { usePageBanner } from "@/stores/page-banner";
import { activityTypeStyle, subjectPhrase } from "./activity-type-style";

// The one Log activity drawer (decision 2026-11-04, design sales-activities-tasks/QuickLog).
// Any page opens it with its context set: an initiative, an account, or a contact (account
// context with `contact_ids`). `type_id` pre-selects the type (Log activity split button).
export type ActivityPreset = {
  context_type: ContextType;
  account_id?: string;
  account_name?: string;
  initiative_id?: string;
  initiative_label?: string;
  type_id?: string;
  contact_ids?: string[];
  /** "What happened" typed in the Activities page quick composer. */
  notes?: string;
};

type When = "today" | "yesterday" | "pick";

const pad = (n: number) => String(n).padStart(2, "0");
const nowTime = () => {
  const d = new Date();
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
function localParts(iso: string): { date: string; time: string } {
  const d = new Date(iso);
  return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
}
function whenOf(date: string): When {
  return date === isoDaysFromToday(0) ? "today" : date === isoDaysFromToday(-1) ? "yesterday" : "pick";
}

export function ActivityFormDrawer({
  open,
  activity,
  preset,
  onClose,
  onSaved,
}: {
  open: boolean;
  activity: Activity | null;
  preset?: ActivityPreset;
  onClose: () => void;
  /** After a new activity is logged (before onClose). */
  onSaved?: (activity: Activity) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetContent className="lg:w-[46%]">
        {open ? <ActivityForm key={activity?.id ?? "new"} activity={activity} preset={preset} onClose={onClose} onSaved={onSaved} /> : null}
      </SheetContent>
    </Sheet>
  );
}

/** Why the drawer can't update the initiative's next step (mirrors the API's edit rights and locks). */
function nextStepBlock(si: Initiative): string | null {
  if (!si.can_edit) return "Only the owner, their manager or sales leadership can change this initiative's next step.";
  if (si.disposition) return "Discontinued initiatives are read-only.";
  if (si.stage_type !== "open") return "Closed initiatives can't be edited.";
  return null;
}

function ActivityForm({
  activity,
  preset,
  onClose,
  onSaved,
}: {
  activity: Activity | null;
  preset?: ActivityPreset;
  onClose: () => void;
  onSaved?: (activity: Activity) => void;
}) {
  const cfg = useConfig().data;
  const banner = usePageBanner();
  const create = useCreateActivity();
  const update = useUpdateActivity();
  const remove = useDeleteActivity();
  const [deleting, setDeleting] = React.useState(false);
  const pending = create.isPending || update.isPending || remove.isPending;
  const locked = !!activity && !activity.can_edit;

  // --- Context: fixed from the record the drawer was opened from; "Change" picks another.
  const [contextType, setContextType] = React.useState<ContextType>(activity?.context_type ?? preset?.context_type ?? "account");
  const [accountId, setAccountId] = React.useState<string | null>(activity?.account_id ?? preset?.account_id ?? null);
  const [initiativeId, setInitiativeId] = React.useState<string | null>(activity?.initiative_id ?? preset?.initiative_id ?? null);
  const [changing, setChanging] = React.useState(!activity && !preset?.account_id && !preset?.initiative_id);
  const isInitiative = contextType === "initiative";
  const si = useInitiative(initiativeId ?? "", isInitiative).data;
  // The account is the initiative's for an initiative context (contacts are that account's).
  const contextAccountId = isInitiative ? (si?.account_id ?? (activity?.initiative_id === initiativeId ? activity?.account_id : null)) : accountId;
  const account = useAccount(!isInitiative && accountId ? accountId : "").data;
  const accountName = isInitiative ? (si?.account_name ?? "") : (account?.name ?? (accountId === preset?.account_id ? preset?.account_name : activity?.account_name) ?? "");

  // --- Activity fields. `undefined` means "not chosen yet": the suggestion applies.
  const types = lookupsOf(cfg, "ACTIVITY_TYPE", true).filter((l) => l.is_active || l.id === activity?.type_id);
  const purposes = lookupsOf(cfg, "ACTIVITY_PURPOSE", true).filter((l) => l.is_active || l.id === activity?.purpose_id);
  const start = activity ? localParts(activity.activity_at) : { date: isoDaysFromToday(0), time: nowTime() };
  const [typeId, setTypeId] = React.useState<string | null>(activity?.type_id ?? preset?.type_id ?? null);
  const [purposeId, setPurposeId] = React.useState<string | null | undefined>(activity ? activity.purpose_id : undefined);
  const [date, setDate] = React.useState(start.date);
  const [time, setTime] = React.useState(start.time);
  const [when, setWhen] = React.useState<When>(whenOf(start.date));
  const [contactIds, setContactIds] = React.useState<string[]>(activity?.contacts.map((c) => c.id) ?? preset?.contact_ids ?? []);
  const [notes, setNotes] = React.useState(activity?.notes ?? preset?.notes ?? "");
  const [subject, setSubject] = React.useState<string | undefined>(activity?.subject);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [contactOpen, setContactOpen] = React.useState(false);
  const [taskOpen, setTaskOpen] = React.useState(false);

  // Default type: the first "call" type, so the most common entry is one click.
  const chosenType = typeId ?? (activity ? null : (types.find((t) => t.is_active && /call|phone/i.test(t.label)) ?? types.find((t) => t.is_active))?.id ?? null);
  const stage = isInitiative && si ? stageById(cfg, si.sub_stage_id) : undefined;
  const suggestedPurpose = stage?.activity_purpose_id && purposes.some((p) => p.id === stage.activity_purpose_id && p.is_active) ? stage.activity_purpose_id : null;
  const chosenPurpose = purposeId === undefined ? suggestedPurpose : purposeId;

  // Only the context account's contacts, and only once there is an account (the old drawer listed everyone).
  const contacts = useContacts({ account_id: contextAccountId ?? "" }, 0, 200, !!contextAccountId).data?.items ?? [];
  const people = contactAccountGuard(contacts, contextAccountId).filter((c) => c.status === "Active" || contactIds.includes(c.id));
  const chosenNames = people.filter((c) => contactIds.includes(c.id)).map((c) => c.full_name);
  const typeLabel = lookupLabel(cfg, chosenType);
  // Review D3: warn (never block) when a type that isn't a customer interaction names customer contacts.
  const internalWithContacts = !!chosenType && cfg?.lookups.find((l) => l.id === chosenType)?.is_interaction === false && contactIds.length > 0;
  const autoSubject = [
    subjectPhrase(chosenType ? typeLabel : ""),
    chosenNames.length ? chosenNames.join(" and ") : accountName || "the customer",
  ].join(" ") + (chosenPurpose ? ` – ${lookupLabel(cfg, chosenPurpose)}` : "");
  const subjectValue = subject ?? autoSubject;

  // --- Optional extras (new activities only): initiative next step, follow-up task.
  const block = si ? nextStepBlock(si) : null;
  const [updateNext, setUpdateNext] = React.useState<boolean | undefined>(undefined);
  const [nextStep, setNextStep] = React.useState<string | undefined>(undefined);
  const [followUp, setFollowUp] = React.useState<string | null | undefined>(undefined);
  const doNext = !activity && isInitiative && !!si && !block && (updateNext ?? !(si.next_step ?? "").trim());
  const nextStepValue = nextStep ?? si?.next_step ?? "";
  const followUpValue = followUp === undefined ? (si?.next_follow_up_date ?? "") : (followUp ?? "");
  const [addTask, setAddTask] = React.useState(false);
  const [task, setTask] = React.useState({ title: "", assignee_id: null as string | null, assignee_label: undefined as string | undefined, due_date: isoDaysFromToday(1) });

  const changeContext = (type: ContextType) => {
    setContextType(type);
    setContactIds([]);
    if (type === "account") setInitiativeId(null);
  };
  const pickAccount = (id: string | null) => {
    setAccountId(id);
    setContactIds([]);
  };
  const pickInitiative = (id: string | null) => {
    setInitiativeId(id);
    setContactIds([]);
    setPurposeId(undefined);
  };
  const pickWhen = (w: When | null) => {
    if (!w) return;
    setWhen(w);
    if (w === "today") setDate(isoDaysFromToday(0));
    if (w === "yesterday") setDate(isoDaysFromToday(-1));
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!chosenType) errs.type = "Choose what kind of activity it was.";
    if (!subjectValue.trim()) errs.subject = "Subject is required.";
    if (!isInitiative && !accountId) errs.context = "Choose the account.";
    if (isInitiative && !initiativeId) errs.context = "Choose the Sales Initiative.";
    if (!date || !time) errs.when = "Give the date and time.";
    if (addTask && (!task.title.trim() || !task.assignee_id || !task.due_date)) errs.task = "The follow-up task needs a title, an assignee and a due date.";
    setErrors(errs);
    if (Object.keys(errs).length) return banner.showError("Please fix the highlighted fields.");
    const onError = (err: Error) => banner.showError(err instanceof ApiError ? err.message : "Could not save the activity.");
    const body = {
      type_id: chosenType!, purpose_id: chosenPurpose ?? null, subject: subjectValue.trim(), activity_at: new Date(`${date}T${time}`).toISOString(),
      contact_ids: contactIds, notes: notes.trim() || null,
    };
    if (activity) {
      update.mutate({ id: activity.id, ...body }, { onSuccess: () => { banner.showSuccess(`${activity.code} updated.`); onClose(); }, onError });
      return;
    }
    const payload: ActivityPayload = {
      ...body, context_type: contextType, account_id: isInitiative ? null : accountId, initiative_id: isInitiative ? initiativeId : null,
      follow_up_required: addTask,
      initiative_update: doNext ? { next_step: nextStepValue.trim() || null, next_follow_up_date: followUpValue || null } : null,
      follow_up_task: addTask ? { title: task.title.trim(), assignee_id: task.assignee_id!, due_date: task.due_date } : null,
    };
    create.mutate(payload, {
      onSuccess: (a) => {
        banner.showSuccess(`${a.code} logged.${doNext ? " Next step updated." : ""}${addTask ? " Follow-up task created." : ""}`);
        onSaved?.(a);
        onClose();
      },
      onError,
    });
  };

  const contextLabel = isInitiative ? (si ? `${si.code} · ${si.name}` : (preset?.initiative_label ?? activity?.initiative_label ?? "")) : accountName;
  const summary = activity
    ? null
    : [
        `Saves to ${isInitiative ? [si?.name, accountName].filter(Boolean).join(" and ") : accountName || "the account"}`,
        doNext ? "updates next step" : null,
        addTask ? "creates 1 task" : null,
      ].filter(Boolean).join(" · ");

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <SheetHeader>
        <SheetTitle>{activity ? `Activity ${activity.code}` : "Log activity"}</SheetTitle>
        <SheetDescription>
          {locked ? "Activities can be changed by their creator within 7 days of logging; this one is read-only." : "Record what happened while it is fresh."}
        </SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-6 overflow-y-auto px-6 py-4">
        {/* Context chip, or the pickers while changing it. */}
        {changing && !activity ? (
          <div className="space-y-3 rounded-lg border border-line p-3">
            <Segmented<ContextType>
              options={[{ value: "initiative", label: "Sales Initiative" }, { value: "account", label: "Account" }]}
              value={contextType}
              onChange={changeContext}
            />
            {isInitiative ? (
              <Field label="Sales Initiative" required error={errors.context}>
                <InitiativeCombo value={initiativeId} onChange={pickInitiative} initialLabel={initiativeId === preset?.initiative_id ? preset?.initiative_label : undefined} />
              </Field>
            ) : (
              <Field label="Account" required hint="Approved accounts only." error={errors.context}>
                <AccountCombo value={accountId} onChange={pickAccount} initialLabel={accountId === preset?.account_id ? preset?.account_name : undefined} />
              </Field>
            )}
            {(isInitiative ? initiativeId : accountId) ? (
              <Button type="button" variant="link" className="h-auto p-0" onClick={() => setChanging(false)}>Done</Button>
            ) : null}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-brand-border-soft bg-brand-wash px-3 py-2 text-sm">
            {isInitiative && si ? <MainStatusBadge status={si.main_status} stageType={si.stage_type} /> : <span className="text-xs font-bold text-slate-500 uppercase">Account</span>}
            <span className="font-semibold text-slate-900">{contextLabel || "…"}</span>
            {isInitiative && si ? <span className="text-slate-500">· {si.account_name} · {si.sub_stage_name}</span> : null}
            {!activity ? (
              <Button type="button" variant="link" className="ml-auto h-auto p-0" onClick={() => setChanging(true)}>Change</Button>
            ) : null}
          </div>
        )}

        <Field label="What kind of activity?" required error={errors.type}>
          <ChoiceChips
            ariaLabel="Activity type"
            size="tile"
            options={types.map((t) => ({ value: t.id, label: t.label, icon: activityTypeStyle(t.label).Icon }))}
            value={chosenType}
            onChange={setTypeId}
            disabled={locked}
          />
        </Field>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="When?" required error={errors.when}>
            <div className="space-y-2">
              <ChoiceChips<When>
                ariaLabel="When"
                options={[{ value: "today", label: "Today" }, { value: "yesterday", label: "Yesterday" }, { value: "pick", label: "Pick date…" }]}
                value={when}
                onChange={pickWhen}
                disabled={locked}
              />
              {when === "pick" ? <Input type="date" aria-label="Activity date" className="h-10 w-48" value={date} disabled={locked} onChange={(e) => setDate(e.target.value)} /> : null}
            </div>
          </Field>
          <Field label="Time" htmlFor="act-time">
            <Input id="act-time" type="time" className="h-10 w-36" value={time} disabled={locked} onChange={(e) => setTime(e.target.value)} />
          </Field>
        </div>

        <Field label="Who was there?" hint={contextAccountId ? `Contacts at ${accountName || "the account"}` : "Choose the context first."}>
          <div className="flex flex-wrap items-center gap-2">
            {people.length ? (
              <ChoiceChips
                multiple
                ariaLabel="Contacts present"
                options={people.map((c) => ({ value: c.id, label: c.account_role ? `${c.full_name} · ${c.account_role}` : c.full_name }))}
                value={contactIds}
                onChange={setContactIds}
                disabled={locked}
              />
            ) : contextAccountId ? (
              <span className="text-sm text-slate-500">No active contacts yet.</span>
            ) : null}
            {contextAccountId && !locked ? (
              <Button type="button" variant="outline" size="sm" className="h-8 rounded-full" onClick={() => setContactOpen(true)}>
                <Plus className="size-3.5" /> New contact
              </Button>
            ) : null}
          </div>
        </Field>

        {internalWithContacts ? (
          <p className="-mt-3 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">
            {typeLabel} doesn&apos;t count as a customer interaction, but customer contacts are ticked. If you met the customer, choose another type.
          </p>
        ) : null}

        <Field label="Purpose" hint={suggestedPurpose && chosenPurpose === suggestedPurpose && stage ? `Suggested from the stage, ${stage.name}` : undefined}>
          <ChoiceChips
            ariaLabel="Purpose"
            allowEmpty
            options={purposes.map((p) => ({ value: p.id, label: p.label }))}
            value={chosenPurpose ?? null}
            onChange={(v) => setPurposeId(v)}
            disabled={locked}
          />
        </Field>

        <Field label="What happened?" htmlFor="act-notes">
          <Textarea id="act-notes" rows={5} value={notes} disabled={locked} placeholder="Decisions, concerns, what was agreed…" onChange={(e) => setNotes(e.target.value)} />
        </Field>

        <Field label="Subject" htmlFor="act-subject" required error={errors.subject} hint={subject === undefined ? "Filled in for you. Edit if you like." : undefined}>
          <Input id="act-subject" className="h-10" value={subjectValue} disabled={locked} onChange={(e) => setSubject(e.target.value)} />
        </Field>

        {!activity && isInitiative && si ? (
          <section className="space-y-3 rounded-lg border border-line p-4">
            <label className="flex items-center gap-2 text-sm font-bold text-slate-800">
              <Checkbox checked={doNext} disabled={!!block} onCheckedChange={(v) => setUpdateNext(v === true)} /> Update the initiative&apos;s next step
            </label>
            {block ? (
              <p className="text-xs text-slate-500">{block}</p>
            ) : doNext ? (
              <>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Field label="Next step" htmlFor="act-next">
                    <Input id="act-next" className="h-10" value={nextStepValue} onChange={(e) => setNextStep(e.target.value)} />
                  </Field>
                  <Field label="Follow-up date" htmlFor="act-follow">
                    <Input id="act-follow" type="date" className="h-10" value={followUpValue} onChange={(e) => setFollowUp(e.target.value || null)} />
                  </Field>
                </div>
                {!(si.next_step ?? "").trim() ? <p className="text-xs text-slate-500">The list shows &quot;No next step&quot; for this initiative today. This fills it in.</p> : null}
              </>
            ) : si.next_step ? (
              <p className="text-xs text-slate-500">
                Currently: {si.next_step}{si.next_follow_up_date ? ` (follow up ${formatDayMonYear(si.next_follow_up_date)})` : ""}
              </p>
            ) : null}
          </section>
        ) : null}

        {!activity ? (
          <section className="space-y-3 rounded-lg border border-line p-4">
            <label className="flex items-center gap-2 text-sm font-bold text-slate-800">
              <Checkbox checked={addTask} onCheckedChange={(v) => setAddTask(v === true)} /> Create a follow-up task
            </label>
            {addTask ? (
              <div className="space-y-4">
                <TaskTemplateChips title={task.title} onPick={(title) => setTask((t) => ({ ...t, title }))} />
                <Field label="Task" htmlFor="act-task-title" required error={errors.task}>
                  <Input id="act-task-title" className="h-10" value={task.title} onChange={(e) => setTask((t) => ({ ...t, title: e.target.value }))} />
                </Field>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Field label="Assign to" required>
                    <ResourcePicker
                      value={task.assignee_id}
                      initialLabel={task.assignee_label}
                      onChange={(id) => setTask((t) => ({ ...t, assignee_id: id, assignee_label: undefined }))}
                    />
                    <UsualAssigneeHint title={task.title} assigneeId={task.assignee_id} onUse={(id, name) => setTask((t) => ({ ...t, assignee_id: id, assignee_label: name }))} />
                  </Field>
                  <Field label="Due" required>
                    <DuePresets value={task.due_date} onChange={(due_date) => setTask((t) => ({ ...t, due_date }))} />
                  </Field>
                </div>
              </div>
            ) : null}
          </section>
        ) : null}

        {activity ? (
          <div className="space-y-4 border-t border-slate-100 pt-4">
            {!locked ? (
              <Button type="button" variant="outline" onClick={() => setTaskOpen(true)}>
                <ListPlus className="size-4" /> Create follow-up task
              </Button>
            ) : null}
            <AttachmentsPanel entityType="activity" entityId={activity.id} readOnly={locked} />
          </div>
        ) : null}
      </div>
      <SheetFooter>
        {summary ? <p className="mr-auto self-center text-xs text-slate-500">{summary}</p> : null}
        {activity ? (
          // Delete lives here, not on the list rows (review A6), behind a confirmation.
          <div className="mr-auto">
            <GatedButton type="button" variant="outline" className="text-danger" reason={deleteBlock(activity)} disabled={pending} onClick={() => setDeleting(true)}>
              <Trash2 className="size-4" /> Delete
            </GatedButton>
          </div>
        ) : null}
        <Button type="button" variant="outline" onClick={onClose} disabled={pending}>Cancel</Button>
        {!locked ? (
          <Button type="submit" disabled={pending}>
            {pending ? <ButtonSpinner /> : null}
            {activity ? "Save changes" : "Log activity"}
          </Button>
        ) : null}
      </SheetFooter>
      {activity ? (
        <ConfirmationDialog
          open={deleting}
          onOpenChange={setDeleting}
          title="Delete activity?"
          message={`${activity.code} · ${activity.subject} will be removed, with its attachments. This can't be undone.`}
          onConfirm={() =>
            remove.mutate(activity.id, {
              onSuccess: () => {
                banner.showSuccess(`${activity.code} deleted.`);
                setDeleting(false);
                onClose();
              },
              onError: (err) => {
                setDeleting(false);
                banner.showError(err instanceof ApiError ? err.message : "Could not delete the activity.");
              },
            })
          }
        />
      ) : null}
      {contextAccountId ? (
        <ContactFormDrawer open={contactOpen} contact={null} accountId={contextAccountId} accountName={accountName} onClose={() => setContactOpen(false)} />
      ) : null}
      {activity ? (
        <TaskFormDrawer
          open={taskOpen}
          task={null}
          preset={{ source_activity_id: activity.id, source_label: `${activity.code} · ${activity.subject}`, account_id: activity.account_id, account_name: activity.account_name, initiative_id: activity.initiative_id ?? undefined, initiative_label: activity.initiative_label || undefined }}
          onClose={() => setTaskOpen(false)}
        />
      ) : null}
    </form>
  );
}

/** Why Delete is unavailable (mirrors the API: the edit window, and follow-up tasks keep it). */
function deleteBlock(a: Activity): string | null {
  if (!a.can_edit) return "Only whoever logged it can delete it, within 7 days of logging it.";
  if (a.task_count) return `${a.task_count} follow-up task${a.task_count > 1 ? "s" : ""} refer to this activity, so it can't be deleted.`;
  return null;
}

/** Belt and braces: never offer a contact of another account (the list is filtered server-side). */
function contactAccountGuard<T extends { account_id: string }>(rows: T[], accountId: string | null | undefined): T[] {
  return accountId ? rows.filter((c) => c.account_id === accountId) : [];
}
