"use client";

import * as React from "react";
import Link from "next/link";
import { AlertCircle, CheckCircle2, Circle, Pencil, Plus, Trash2 } from "lucide-react";

import { ConfirmationDialog } from "@/components/forms/confirmation-dialog";
import { EmptyState } from "@/components/forms/empty-state";
import { PaginationBar } from "@/components/forms/pagination-bar";
import { StatusBadge } from "@/components/forms/status-badge";
import { Card, LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { ApiError } from "@/lib/api/client";
import { CONTEXT_LABELS, CONTEXT_ROUTES, TASK_STATUSES, useDeleteTask, useTasks, useUpdateTask, type ContextType, type Task, type TaskStatus } from "@/lib/api/engagement";
import { formatDayMonYear } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";
import { TaskFormDrawer } from "./task-form-drawer";

export function TaskRows({ items, showContext, onEdit }: { items: Task[]; showContext?: boolean; onEdit: (t: Task) => void }) {
  const update = useUpdateTask();
  const remove = useDeleteTask();
  const banner = usePageBanner();
  const [pendingDelete, setPendingDelete] = React.useState<Task | null>(null);
  const setStatus = (t: Task, status: TaskStatus) =>
    update.mutate(
      { id: t.id, status },
      {
        onSuccess: () => status === "Completed" && banner.showSuccess(`Completed “${t.title}”.`),
        onError: (err) => banner.showError(err instanceof ApiError ? err.message : "Could not update the task."),
      }
    );

  return (
    <>
      <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
        {items.map((t) => {
          const done = t.status === "Completed";
          return (
            <li key={t.id} className="flex items-start gap-3 px-4 py-3">
              <button
                type="button"
                aria-label={done ? "Mark not started" : "Mark complete"}
                disabled={t.status === "Cancelled"}
                onClick={() => setStatus(t, done ? "Not Started" : "Completed")}
                className={cn("mt-0.5 shrink-0", done ? "text-emerald-500" : "text-slate-300 hover:text-emerald-500")}
              >
                {done ? <CheckCircle2 className="size-5" /> : <Circle className="size-5" />}
              </button>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={cn("text-sm font-semibold", done || t.status === "Cancelled" ? "text-slate-400 line-through" : "text-slate-900")}>
                    {t.title}
                  </span>
                  <StatusBadge value={t.priority} />
                  {t.is_overdue ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700">
                      <AlertCircle className="size-3" /> Overdue
                    </span>
                  ) : null}
                </div>
                <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-slate-500">
                  <span className={cn(t.is_overdue && "font-semibold text-red-600")}>Due {formatDayMonYear(t.due_date)}</span>
                  <span>
                    {t.assignee_name} · {t.department}
                  </span>
                  {showContext && t.context_type && t.context_id ? (
                    <Link href={`${CONTEXT_ROUTES[t.context_type]}/${t.context_id}`} className="font-semibold text-[#1a6fc4] hover:underline">
                      {CONTEXT_LABELS[t.context_type]}: {t.context_label}
                    </Link>
                  ) : null}
                </div>
              </div>
              <NativeSelect aria-label="Status" value={t.status} onChange={(e) => setStatus(t, e.target.value as TaskStatus)} wrapperClassName="w-40" className="h-9">
                {TASK_STATUSES.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </NativeSelect>
              <button type="button" aria-label="Edit task" className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700" onClick={() => onEdit(t)}>
                <Pencil className="size-4" />
              </button>
              <button
                type="button"
                aria-label="Delete task"
                disabled={!t.can_delete}
                title={t.can_delete ? undefined : "Only the creator or sales leadership can delete a task"}
                className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-30"
                onClick={() => setPendingDelete(t)}
              >
                <Trash2 className="size-4" />
              </button>
            </li>
          );
        })}
      </ul>
      <ConfirmationDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => !open && setPendingDelete(null)}
        title="Delete task?"
        message={pendingDelete ? `“${pendingDelete.title}” will be removed.` : ""}
        confirmLabel="Delete"
        confirmVariant="destructive"
        onConfirm={() => {
          const target = pendingDelete;
          setPendingDelete(null);
          if (target)
            remove.mutate(target.id, {
              onSuccess: () => banner.showSuccess("Task deleted."),
              onError: (err) => banner.showError(err instanceof ApiError ? err.message : "Could not delete the task."),
            });
        }}
      />
    </>
  );
}

const PAGE_SIZE = 20;

/** Tasks linked to one record, with "New task" pre-linked to it. */
export function RecordTasks({ contextType, contextId, label }: { contextType: ContextType; contextId: string; label?: string }) {
  const [skip, setSkip] = React.useState(0);
  const [drawer, setDrawer] = React.useState<{ open: boolean; task: Task | null }>({ open: false, task: null });
  const list = useTasks({ contextType, contextId, skip, limit: PAGE_SIZE });
  return (
    <Card
      title="Tasks"
      actions={
        <Button size="sm" onClick={() => setDrawer({ open: true, task: null })}>
          <Plus className="size-3.5" /> New task
        </Button>
      }
    >
      {list.isError ? (
        <QueryErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : list.isPending ? (
        <LoadingState />
      ) : list.data.total === 0 ? (
        <EmptyState>No tasks yet.</EmptyState>
      ) : (
        <>
          <TaskRows items={list.data.items} onEdit={(t) => setDrawer({ open: true, task: t })} />
          <PaginationBar skip={skip} limit={PAGE_SIZE} total={list.data.total} onPageChange={setSkip} />
        </>
      )}
      <TaskFormDrawer
        open={drawer.open}
        task={drawer.task}
        preset={{ contextType, contextId, label }}
        onClose={() => setDrawer({ open: false, task: null })}
      />
    </Card>
  );
}
