"use client";

import * as React from "react";

import { AttachmentsPanel } from "@/components/attachments/attachments-panel";
import { AccountCombo } from "@/components/forms/account-combo";
import { ButtonSpinner, Field, Segmented } from "@/components/forms/form-primitives";
import { LeadCombo } from "@/components/forms/lead-combo";
import { OpportunityCombo } from "@/components/forms/opportunity-combo";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { HistoryPanel } from "@/components/shared/history-panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { ApiError } from "@/lib/api/client";
import { TASK_STATUSES, useCreateTask, useUpdateTask, type Task, type TaskPayload, type TaskStatus } from "@/lib/api/engagement";
import { isoDaysFromToday } from "@/lib/format-date";
import { usePageBanner } from "@/stores/page-banner";
import { DuePresets, TaskTemplateChips, UsualAssigneeHint } from "./task-form-parts";
import { TaskStatusChip } from "./task-status-chip";

// The one Task drawer (decision 2026-11-04, design sales-activities-tasks/TaskForm). Any page
// opens it with its context set: a lead, an opportunity, an account, or a source activity.
export type TaskPreset = {
  account_id?: string;
  account_name?: string;
  lead_id?: string;
  opportunity_id?: string;
  record_label?: string;
  source_activity_id?: string;
  source_label?: string;
};

export function TaskFormDrawer({ open, task, preset, onClose }: { open: boolean; task: Task | null; preset?: TaskPreset; onClose: () => void }) {
  return (
    <Sheet open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetContent className="rounded-l-panel border-surface shadow-panel sm:w-[520px] lg:w-[520px]">{open ? <TaskForm key={task?.id ?? "new"} task={task} preset={preset} onClose={onClose} /> : null}</SheetContent>
    </Sheet>
  );
}

function TaskForm({ task, preset, onClose }: { task: Task | null; preset?: TaskPreset; onClose: () => void }) {
  const banner = usePageBanner();
  const create = useCreateTask();
  const update = useUpdateTask();
  const pending = create.isPending || update.isPending;
  const [d, setD] = React.useState({
    title: task?.title ?? "",
    description: task?.description ?? "",
    assignee_id: task?.assignee_id ?? null,
    assignee_label: task?.assignee_name as string | undefined,
    due_date: task?.due_date ?? isoDaysFromToday(1),
    status: (task?.status ?? "Not Started") as TaskStatus,
    closing_note: "",
    account_id: task?.account_id ?? preset?.account_id ?? null,
    lead_id: task?.lead_id ?? preset?.lead_id ?? null,
    opportunity_id: task?.opportunity_id ?? preset?.opportunity_id ?? null,
  });
  const set = (patch: Partial<typeof d>) => setD((x) => ({ ...x, ...patch }));
  const [changing, setChanging] = React.useState(!task && !preset?.source_activity_id && !preset?.opportunity_id && !preset?.lead_id && !preset?.account_id);
  const [errors, setErrors] = React.useState<Record<string, string>>({});

  const closed = !!task && (task.status === "Completed" || task.status === "Cancelled");
  // The assignee progresses the task; whoever assigned it (or their manager / leadership) edits it.
  const full = !task || task.can_edit;
  const progressOnly = !!task && !task.can_edit && task.can_progress;
  const statusOptions = TASK_STATUSES.filter((s) => full || s !== "Cancelled").map((s) => ({ value: s, label: s }));
  // An outcome / reason goes with the move to Completed / Cancelled (API rule, decision 2026-11-04).
  const closing = !!task && !closed && d.status !== task.status && (d.status === "Completed" || d.status === "Cancelled");
  const cancelling = closing && d.status === "Cancelled";

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!d.title.trim()) errs.title = "What needs doing?";
    if (!d.assignee_id) errs.assignee = "Choose who should do it.";
    if (!d.due_date) errs.due = "Choose a due date.";
    if (cancelling && !d.closing_note.trim()) errs.closing = "Say why it is cancelled.";
    setErrors(errs);
    if (Object.keys(errs).length) return banner.showError("Please fix the highlighted fields.");
    const onError = (err: Error) => banner.showError(err instanceof ApiError ? err.message : "Could not save the task.");
    if (task) {
      const note = closing ? { closing_note: d.closing_note.trim() || null } : {};
      const body: Partial<TaskPayload> = progressOnly
        ? { status: d.status, description: d.description || null, ...note }
        : closed
          ? { description: d.description || null } // Details stay editable on a closed task (review T5)
          : { title: d.title.trim(), description: d.description || null, assignee_id: d.assignee_id!, due_date: d.due_date, status: d.status, ...note };
      update.mutate({ id: task.id, ...body }, { onSuccess: () => { banner.showSuccess(`${task.code} updated.`); onClose(); }, onError });
    } else {
      create.mutate(
        {
          title: d.title.trim(), description: d.description || null, assignee_id: d.assignee_id!, due_date: d.due_date,
          account_id: d.account_id, lead_id: d.lead_id, opportunity_id: d.opportunity_id, source_activity_id: preset?.source_activity_id ?? null,
        },
        { onSuccess: (t) => { banner.showSuccess(`${t.code} assigned to ${t.assignee_name}.`); onClose(); }, onError }
      );
    }
  };

  const contextLabel = task
    ? task.record_label || task.account_name
    : ((d.opportunity_id && d.opportunity_id === preset?.opportunity_id) || (d.lead_id && d.lead_id === preset?.lead_id) ? preset?.record_label : undefined) ?? (d.account_id === preset?.account_id ? preset?.account_name : undefined);
  const sourceLabel = task?.source_activity_label || preset?.source_label;
  const editable = full && !closed;
  // Its opportunity is closed: nothing on the task changes, details and files included (decision 2026-12-03).
  const frozen = !!task?.locked_reason;

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      {/* Header of the redesign's side panel (`.drill`): kind, title, then status chips and who assigned it. */}
      <SheetHeader className="gap-0 px-6 pt-6 pb-4">
        <p className="text-xs text-ink-muted">{task ? task.code : "Tasks"}</p>
        <SheetTitle className="mt-1 mb-1 pr-8 text-xl font-medium tracking-tight">{task ? task.title : "New task"}</SheetTitle>
        <SheetDescription asChild={!!task} className="text-xs">
          {task ? (
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <TaskStatusChip status={task.status} />
              {task.is_overdue ? <span className="inline-flex h-5 items-center rounded-badge bg-danger-soft px-[7px] text-2xs font-semibold text-danger">Overdue</span> : null}
              <span>
                {task.code} · assigned by {task.assigned_by_name}
              </span>
            </div>
          ) : (
            "Follow-ups for anyone: Sales, Presales, Delivery, Finance, Legal. They get a notification."
          )}
        </SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-6 overflow-y-auto px-6 py-4">
        {frozen ? (
          <p className="rounded-lg border border-warning-border bg-warning-soft p-3 text-xs text-warning-strong">{task?.locked_reason}</p>
        ) : null}
        {changing ? (
          <div className="grid grid-cols-1 gap-4 rounded-lg border border-line p-3 sm:grid-cols-2">
            <Field label="Account" hint="Optional.">
              <AccountCombo value={d.account_id} onChange={(id) => set({ account_id: id, lead_id: null, opportunity_id: null })} selectableOnly={false} initialLabel={d.account_id === preset?.account_id ? preset?.account_name : undefined} />
            </Field>
            <Field label="Opportunity" hint="Optional; sets the account.">
              <OpportunityCombo value={d.opportunity_id} onChange={(id) => set({ opportunity_id: id, lead_id: id ? null : d.lead_id })} accountId={d.account_id} initialLabel={d.opportunity_id === preset?.opportunity_id ? preset?.record_label : undefined} />
            </Field>
            <Field label="Lead" hint="Optional, instead of an opportunity; sets the account.">
              <LeadCombo value={d.lead_id} onChange={(id) => set({ lead_id: id, opportunity_id: id ? null : d.opportunity_id })} accountId={d.account_id} initialLabel={d.lead_id === preset?.lead_id ? preset?.record_label : undefined} />
            </Field>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-brand-border-soft bg-brand-wash px-3 py-2 text-sm">
            <span className="text-ink-muted">For</span>
            <span className="font-semibold text-ink">{contextLabel || "no account, lead or opportunity"}</span>
            {sourceLabel ? <span className="text-ink-muted">· from {sourceLabel}</span> : null}
            {!task && !preset?.source_activity_id ? (
              <Button type="button" variant="link" className="ml-auto h-auto p-0" onClick={() => setChanging(true)}>Change</Button>
            ) : null}
          </div>
        )}

        <Field label="What needs doing?" htmlFor="task-title" required error={errors.title}>
          <div className="space-y-2">
            {editable ? <TaskTemplateChips title={d.title} onPick={(title) => set({ title })} /> : null}
            <Input id="task-title" className="h-10" value={d.title} disabled={!editable} onChange={(e) => set({ title: e.target.value })} />
          </div>
        </Field>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Who should do it?" required error={errors.assignee} hint={task && editable ? "Reassigning keeps the previous owner in the history." : undefined}>
            <ResourcePicker value={d.assignee_id} initialLabel={d.assignee_label} disabled={!editable} onChange={(id) => set({ assignee_id: id, assignee_label: undefined })} />
            {editable ? <UsualAssigneeHint title={d.title} assigneeId={d.assignee_id} onUse={(id, name) => set({ assignee_id: id, assignee_label: name })} /> : null}
          </Field>
          <Field label="When is it due?" required error={errors.due}>
            <DuePresets value={d.due_date} disabled={!editable} onChange={(due_date) => set({ due_date })} />
          </Field>
        </div>

        {task ? (
          <Field label="Status">
            <Segmented<TaskStatus> options={statusOptions} value={d.status} disabled={closed || (!full && !progressOnly)} onChange={(status) => set({ status })} className="flex-wrap" />
          </Field>
        ) : null}
        {closing ? (
          <Field label={cancelling ? "Why is it cancelled?" : "Outcome (optional)"} htmlFor="task-closing" required={cancelling} error={errors.closing}>
            <Textarea
              id="task-closing"
              rows={2}
              value={d.closing_note}
              placeholder={cancelling ? "e.g. No longer needed after scope change" : "e.g. Proposal v2 sent to the customer"}
              onChange={(e) => set({ closing_note: e.target.value })}
            />
          </Field>
        ) : closed && task?.closing_note ? (
          <Field label={task.status === "Cancelled" ? "Why it was cancelled" : "Outcome"}>
            <p className="text-sm whitespace-pre-wrap text-ink-body">{task.closing_note}</p>
          </Field>
        ) : null}

        <Field label="Details" htmlFor="task-desc" hint="Optional: context, progress notes.">
          <Textarea id="task-desc" rows={3} value={d.description} disabled={frozen} onChange={(e) => set({ description: e.target.value })} />
        </Field>

        {task ? (
          <div className="space-y-4 border-t border-line-soft pt-4">
            <AttachmentsPanel entityType="task" entityId={task.id} readOnly={frozen} />
            <div>
              <h3 className="mb-2 text-sm font-bold text-ink">History</h3>
              <HistoryPanel entityType="task" entityId={task.id} />
            </div>
          </div>
        ) : null}
      </div>
      {/* UX DESIGN.md (2026-11-23): right-aligned, Cancel then the primary action last. */}
      <SheetFooter className="gap-2">
        <Button type="button" variant="ghost" onClick={onClose} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending || (!!task && !task.can_edit && !task.can_progress)}>
          {pending ? <ButtonSpinner /> : null}
          {task ? "Save" : "Create task"}
        </Button>
      </SheetFooter>
    </form>
  );
}
