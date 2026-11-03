"use client";

import * as React from "react";

import { ContextPicker } from "@/components/forms/context-picker";
import { ButtonSpinner, Field } from "@/components/forms/form-primitives";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { ApiError } from "@/lib/api/client";
import { todayIso } from "@/lib/api/config";
import {
  DEPARTMENTS,
  TASK_PRIORITIES,
  TASK_STATUSES,
  useCreateTask,
  useUpdateTask,
  type ContextType,
  type Department,
  type Task,
  type TaskPriority,
  type TaskStatus,
} from "@/lib/api/engagement";
import { usePageBanner } from "@/stores/page-banner";
import { useSession } from "@/stores/session";

export function TaskFormDrawer({
  open,
  task,
  preset,
  onClose,
}: {
  open: boolean;
  task: Task | null;
  preset?: { contextType: ContextType; contextId: string; label?: string };
  onClose: () => void;
}) {
  return (
    <Sheet open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetContent>
        <TaskForm task={task} preset={preset} onClose={onClose} />
      </SheetContent>
    </Sheet>
  );
}

function TaskForm({
  task,
  preset,
  onClose,
}: {
  task: Task | null;
  preset?: { contextType: ContextType; contextId: string; label?: string };
  onClose: () => void;
}) {
  const userId = useSession((s) => s.user?.id ?? null);
  const [title, setTitle] = React.useState(task?.title ?? "");
  const [description, setDescription] = React.useState(task?.description ?? "");
  const [assignee, setAssignee] = React.useState<string | null>(task?.assignee_id ?? userId);
  const [department, setDepartment] = React.useState<Department>(task?.department ?? "Sales");
  const [due, setDue] = React.useState(task?.due_date ?? todayIso());
  const [priority, setPriority] = React.useState<TaskPriority>(task?.priority ?? "Medium");
  const [status, setStatus] = React.useState<TaskStatus>(task?.status ?? "Not Started");
  const [ctxType, setCtxType] = React.useState<ContextType | null>(task?.context_type ?? preset?.contextType ?? null);
  const [ctxId, setCtxId] = React.useState<string | null>(task?.context_id ?? preset?.contextId ?? null);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const create = useCreateTask();
  const update = useUpdateTask();
  const banner = usePageBanner();
  const pending = create.isPending || update.isPending;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (!title.trim()) next.title = "Title is required.";
    if (!assignee) next.assignee = "Choose who does it.";
    if (!due) next.due = "Due date is required.";
    if (ctxType && !ctxId) next.context = "Pick the record, or choose Not linked.";
    setErrors(next);
    if (Object.keys(next).length) return;
    const payload = { title: title.trim(), description: description || null, assignee_id: assignee, department, due_date: due, priority, status };
    const onError = (err: Error) => banner.showError(err instanceof ApiError ? err.message : "Could not save the task.");
    if (task) update.mutate({ id: task.id, ...payload }, { onSuccess: () => (banner.showSuccess("Task updated."), onClose()), onError });
    else
      create.mutate(
        { ...payload, context_type: ctxType, context_id: ctxId },
        { onSuccess: () => (banner.showSuccess("Task created."), onClose()), onError }
      );
  };

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <SheetHeader>
        <SheetTitle>{task ? "Edit task" : "New task"}</SheetTitle>
        <SheetDescription>Assign follow-ups to sales, presales, delivery, finance, legal or anyone else.</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4">
        <Field label="Title" htmlFor="task-title" required error={errors.title}>
          <Input id="task-title" className="h-11" value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Assignee" required error={errors.assignee}>
            <ResourcePicker value={assignee} onChange={setAssignee} initialLabel={task?.assignee_name} />
          </Field>
          <Field label="Department" htmlFor="task-dept">
            <NativeSelect id="task-dept" value={department} onChange={(e) => setDepartment(e.target.value as Department)}>
              {DEPARTMENTS.map((d) => (
                <option key={d}>{d}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Due date" htmlFor="task-due" required error={errors.due}>
            <Input id="task-due" type="date" className="h-11" value={due} onChange={(e) => setDue(e.target.value)} />
          </Field>
          <Field label="Priority" htmlFor="task-priority">
            <NativeSelect id="task-priority" value={priority} onChange={(e) => setPriority(e.target.value as TaskPriority)}>
              {TASK_PRIORITIES.map((p) => (
                <option key={p}>{p}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Status" htmlFor="task-status">
            <NativeSelect id="task-status" value={status} onChange={(e) => setStatus(e.target.value as TaskStatus)}>
              {TASK_STATUSES.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </NativeSelect>
          </Field>
        </div>
        <Field label="Related to" error={errors.context}>
          <ContextPicker
            contextType={ctxType}
            contextId={ctxId}
            onChange={(t, id) => {
              setCtxType(t);
              setCtxId(id);
            }}
            locked={!!task || !!preset}
            initialLabel={task?.context_label || preset?.label}
            allowNone
          />
        </Field>
        <Field label="Description" htmlFor="task-desc">
          <Textarea id="task-desc" value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
      </div>
      <SheetFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? <ButtonSpinner /> : null}
          {task ? "Save changes" : "Create task"}
        </Button>
      </SheetFooter>
    </form>
  );
}
