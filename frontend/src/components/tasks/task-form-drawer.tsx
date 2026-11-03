"use client";

import * as React from "react";

import { AttachmentsPanel } from "@/components/attachments/attachments-panel";
import { AccountCombo } from "@/components/forms/account-combo";
import { ButtonSpinner, Field } from "@/components/forms/form-primitives";
import { InitiativeCombo } from "@/components/forms/initiative-combo";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { StatusBadge } from "@/components/forms/status-badge";
import { Section } from "@/components/initiatives/initiative-form-drawer";
import { HistoryPanel } from "@/components/shared/history-panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { ApiError } from "@/lib/api/client";
import { TASK_STATUSES, useCreateTask, useUpdateTask, type Task, type TaskStatus } from "@/lib/api/engagement";
import { todayIso } from "@/lib/api/config";
import { usePageBanner } from "@/stores/page-banner";

export type TaskPreset = {
  account_id?: string;
  account_name?: string;
  initiative_id?: string;
  initiative_label?: string;
  source_activity_id?: string;
  source_label?: string;
};

export function TaskFormDrawer({ open, task, preset, onClose }: { open: boolean; task: Task | null; preset?: TaskPreset; onClose: () => void }) {
  return (
    <Sheet open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetContent className="lg:w-[44%]">{open ? <TaskForm key={task?.id ?? "new"} task={task} preset={preset} onClose={onClose} /> : null}</SheetContent>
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
    due_date: task?.due_date ?? todayIso(),
    status: (task?.status ?? "Not Started") as TaskStatus,
    remarks: task?.remarks ?? "",
    account_id: task?.account_id ?? preset?.account_id ?? null,
    initiative_id: task?.initiative_id ?? preset?.initiative_id ?? null,
  });
  const set = (patch: Partial<typeof d>) => setD((x) => ({ ...x, ...patch }));
  const closed = !!task && (task.status === "Completed" || task.status === "Cancelled");
  // The assignee progresses the task; whoever assigned it (or their manager / leadership) edits it.
  const full = !task || task.can_edit;
  const progressOnly = !!task && !task.can_edit && task.can_progress;
  const statusOptions = TASK_STATUSES.filter((s) => full || s !== "Cancelled");

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!d.title.trim() || !d.assignee_id || !d.due_date) return banner.showError("Title, assignee and due date are required.");
    const onError = (err: Error) => banner.showError(err instanceof ApiError ? err.message : "Could not save the task.");
    if (task) {
      const body = progressOnly
        ? { status: d.status, remarks: d.remarks || null, description: d.description || null }
        : closed
          ? { remarks: d.remarks || null }
          : { title: d.title.trim(), description: d.description || null, assignee_id: d.assignee_id, due_date: d.due_date, status: d.status, remarks: d.remarks || null };
      update.mutate({ id: task.id, ...body }, { onSuccess: () => { banner.showSuccess(`${task.code} updated.`); onClose(); }, onError });
    } else {
      create.mutate(
        {
          title: d.title.trim(), description: d.description || null, assignee_id: d.assignee_id, due_date: d.due_date, remarks: d.remarks || null,
          account_id: d.account_id, initiative_id: d.initiative_id, source_activity_id: preset?.source_activity_id ?? null,
        },
        { onSuccess: (t) => { banner.showSuccess(`${t.code} assigned to ${t.assignee_name}.`); onClose(); }, onError }
      );
    }
  };

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <SheetHeader>
        <SheetTitle>{task ? `Task ${task.code}` : "New task"}</SheetTitle>
        <SheetDescription>
          {task ? (
            <span className="flex items-center gap-2">
              <StatusBadge value={task.status} /> {task.is_overdue ? <StatusBadge value="Overdue" /> : null} Assigned by {task.assigned_by_name}
            </span>
          ) : preset?.source_label ? (
            `Follow-up of ${preset.source_label}`
          ) : (
            "Tasks can go to anyone: Sales, Presales, Delivery, Finance, Legal and others."
          )}
        </SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-6 overflow-y-auto px-6 py-4">
        <Section title="Task">
          <Field label="Title" htmlFor="task-title" required className="col-span-2">
            <Input id="task-title" className="h-11" value={d.title} disabled={!full || closed} onChange={(e) => set({ title: e.target.value })} />
          </Field>
          <Field label="Assigned to" required hint={task && full && !closed ? "Reassigning keeps the previous owner in the history." : undefined}>
            <ResourcePicker value={d.assignee_id} onChange={(id) => set({ assignee_id: id })} disabled={!full || closed} initialLabel={task?.assignee_name} />
          </Field>
          <Field label="Due date" htmlFor="task-due" required>
            <Input id="task-due" type="date" className="h-11" value={d.due_date} disabled={!full || closed} onChange={(e) => set({ due_date: e.target.value })} />
          </Field>
          {task ? (
            <Field label="Status" htmlFor="task-status">
              <NativeSelect id="task-status" value={d.status} disabled={closed} onChange={(e) => set({ status: e.target.value as TaskStatus })}>
                {statusOptions.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </NativeSelect>
            </Field>
          ) : null}
          <Field label="Description" htmlFor="task-desc" className="col-span-2">
            <Textarea id="task-desc" value={d.description} disabled={closed} onChange={(e) => set({ description: e.target.value })} />
          </Field>
          <Field label="Remarks" htmlFor="task-remarks" className="col-span-2">
            <Textarea id="task-remarks" value={d.remarks} onChange={(e) => set({ remarks: e.target.value })} />
          </Field>
        </Section>
        <Section title="Related to">
          {task ? (
            <div className="col-span-2 space-y-1 text-sm text-slate-700">
              <p>Account: {task.account_name || "—"}</p>
              <p>Sales Initiative: {task.initiative_label || "—"}</p>
              <p>Source activity: {task.source_activity_label || "—"}</p>
              {task.parent_task_label ? <p>Parent task: {task.parent_task_label}</p> : null}
            </div>
          ) : preset?.source_activity_id || preset?.initiative_id ? (
            <p className="col-span-2 text-sm text-slate-600">Account and Sales Initiative are taken from {preset.source_label ?? preset.initiative_label}.</p>
          ) : (
            <>
              <Field label="Account">
                <AccountCombo value={d.account_id} onChange={(id) => set({ account_id: id })} selectableOnly={false} initialLabel={preset?.account_name} disabled={!!preset?.account_id} />
              </Field>
              <Field label="Sales Initiative">
                <InitiativeCombo value={d.initiative_id} onChange={(id) => set({ initiative_id: id })} accountId={d.account_id} />
              </Field>
            </>
          )}
        </Section>
        {task ? (
          <div className="space-y-4 border-t border-slate-100 pt-4">
            <AttachmentsPanel entityType="task" entityId={task.id} />
            <div>
              <h3 className="mb-2 text-sm font-bold text-slate-900">History</h3>
              <HistoryPanel entityType="task" entityId={task.id} />
            </div>
          </div>
        ) : null}
      </div>
      <SheetFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={pending}>Cancel</Button>
        <Button type="submit" disabled={pending || (!!task && !task.can_edit && !task.can_progress)}>
          {pending ? <ButtonSpinner /> : null}
          {task ? "Save" : "Assign task"}
        </Button>
      </SheetFooter>
    </form>
  );
}
