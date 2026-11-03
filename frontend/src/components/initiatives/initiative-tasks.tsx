"use client";

import * as React from "react";

import { EmptyState } from "@/components/forms/empty-state";
import { ButtonSpinner } from "@/components/forms/form-primitives";
import { GatedButton } from "@/components/forms/gated-button";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { StatusBadge } from "@/components/forms/status-badge";
import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { TaskFormDrawer } from "@/components/tasks/task-form-drawer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ApiError } from "@/lib/api/client";
import { todayIso } from "@/lib/api/config";
import { useCreateTask, useTasks, useUpdateTask, type Task } from "@/lib/api/engagement";
import type { Initiative } from "@/lib/api/initiatives";
import { formatDayMonYear } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";
import { useSession } from "@/stores/session";

// Tasks tab of the initiative detail page (redesign 2026-11): quick add, then the
// initiative's tasks grouped Overdue / Due this week / Later / Completed / Cancelled.
// The list is what the caller may see (task scope: assignee, assigner, creator, a
// manager's team); one initiative's tasks fit in one page, so grouping is done here.

const LIMIT = 200; // API maximum page size

type Group = { key: string; label: string; tone: string; items: Task[] };

/** Sunday of the current week, as an ISO date ("this week" = today .. Sunday). */
function weekEndIso(today: string): string {
  const d = new Date(`${today}T00:00:00`);
  d.setDate(d.getDate() + ((7 - d.getDay()) % 7));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function groupTasks(tasks: Task[]): Group[] {
  const today = todayIso();
  const weekEnd = weekEndIso(today);
  const open = (t: Task) => t.status === "Not Started" || t.status === "In Progress";
  const byDue = (a: Task, b: Task) => a.due_date.localeCompare(b.due_date);
  const groups: Group[] = [
    { key: "overdue", label: "Overdue", tone: "text-danger", items: tasks.filter((t) => t.is_overdue) },
    { key: "week", label: "Due this week", tone: "text-ink", items: tasks.filter((t) => open(t) && !t.is_overdue && t.due_date <= weekEnd) },
    { key: "later", label: "Later", tone: "text-ink", items: tasks.filter((t) => open(t) && !t.is_overdue && t.due_date > weekEnd) },
    { key: "done", label: "Completed", tone: "text-ink-muted", items: tasks.filter((t) => t.status === "Completed") },
    { key: "cancelled", label: "Cancelled", tone: "text-ink-muted", items: tasks.filter((t) => t.status === "Cancelled") },
  ];
  return groups.map((g) => ({ ...g, items: g.items.sort(byDue) })).filter((g) => g.items.length > 0);
}

export function InitiativeTasks({ si }: { si: Initiative }) {
  const list = useTasks({ initiative_id: si.id, view: "all" }, 0, LIMIT);
  const [opened, setOpened] = React.useState<Task | null>(null);
  const [creatingFull, setCreatingFull] = React.useState(false);
  const label = `${si.code} · ${si.name}`;

  const tasks = list.data?.items ?? [];
  const openCount = tasks.filter((t) => t.status === "Not Started" || t.status === "In Progress").length;
  const overdue = tasks.filter((t) => t.is_overdue).length;

  return (
    <section aria-label="Tasks" className="flex flex-col gap-3.5 rounded-xl border border-line bg-surface px-5 pt-4 pb-5">
      <div>
        <h2 className="text-[15px] font-semibold text-ink">Tasks</h2>
        {list.data ? (
          <p className="text-xs text-ink-muted tabular-nums">
            {openCount} open{overdue ? ` · ${overdue} overdue` : ""} · tasks here also appear in each assignee’s Tasks list
          </p>
        ) : null}
      </div>

      <QuickAdd si={si} onMore={() => setCreatingFull(true)} />

      {list.isLoading ? (
        <LoadingState />
      ) : list.isError ? (
        <QueryErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : tasks.length === 0 ? (
        <EmptyState>No tasks on this initiative yet. Add one above.</EmptyState>
      ) : (
        <>
          {groupTasks(tasks).map((g) => (
            <div key={g.key}>
              <div className={cn("mb-1.5 text-xs font-bold tracking-wide", g.tone)}>
                {g.label} <span className="font-semibold opacity-80 tabular-nums">{g.items.length}</span>
              </div>
              <ul className="overflow-hidden rounded-[10px] border border-line">
                {g.items.map((t) => (
                  <TaskRow key={t.id} task={t} onOpen={() => setOpened(t)} />
                ))}
              </ul>
            </div>
          ))}
          {list.data && list.data.total > tasks.length ? (
            <p className="text-xs text-ink-muted">
              Showing the first {tasks.length} of {list.data.total} tasks; the Tasks screen lists them all.
            </p>
          ) : null}
        </>
      )}

      <TaskFormDrawer
        open={creatingFull || !!opened}
        task={creatingFull ? null : opened}
        preset={creatingFull ? { initiative_id: si.id, initiative_label: label } : undefined}
        onClose={() => {
          setCreatingFull(false);
          setOpened(null);
        }}
      />
    </section>
  );
}

function QuickAdd({ si, onMore }: { si: Initiative; onMore: () => void }) {
  const me = useSession((s) => s.user);
  const create = useCreateTask();
  const banner = usePageBanner();
  const [title, setTitle] = React.useState("");
  const [due, setDue] = React.useState("");
  const [assignee, setAssignee] = React.useState<string | null>(me?.id ?? null);

  const missing = [!title.trim() && "a title", !due && "a due date", !assignee && "an assignee"].filter(Boolean);
  const reason = missing.length ? `Enter ${missing.join(", ")} first.` : null;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (reason || !assignee) return;
    create.mutate(
      { title: title.trim(), initiative_id: si.id, assignee_id: assignee, due_date: due },
      {
        onSuccess: (t) => {
          banner.showSuccess(`Task ${t.code} added for ${t.assignee_name}.`);
          setTitle("");
          setDue("");
        },
        onError: (err) => banner.showError(err instanceof ApiError ? err.message : "Could not add the task."),
      }
    );
  };

  return (
    <form
      onSubmit={submit}
      aria-label="Add a task"
      className="grid items-center gap-2 rounded-[10px] border border-dashed border-field-border bg-surface-subtle p-2.5 sm:grid-cols-[minmax(0,1fr)_150px_200px_auto_auto]"
    >
      <label className="sr-only" htmlFor={`task-title-${si.id}`}>New task</label>
      <Input
        id={`task-title-${si.id}`}
        className="h-9.5 text-sm"
        placeholder="Add a task, e.g. Send kick-off invite"
        value={title}
        maxLength={200}
        onChange={(e) => setTitle(e.target.value)}
      />
      <label className="sr-only" htmlFor={`task-due-${si.id}`}>Due date</label>
      <Input id={`task-due-${si.id}`} type="date" className="h-9.5 text-sm" value={due} onChange={(e) => setDue(e.target.value)} />
      <div>
        <label className="sr-only" htmlFor={`task-assignee-${si.id}`}>Assignee</label>
        <ResourcePicker
          id={`task-assignee-${si.id}`}
          value={assignee}
          onChange={setAssignee}
          initialLabel={assignee === me?.id ? me?.full_name : undefined}
          placeholder="Assignee"
          className="h-9.5 text-sm"
        />
      </div>
      <GatedButton type="submit" reason={reason} size="lg" className="h-9.5" disabled={create.isPending}>
        {create.isPending ? <ButtonSpinner /> : null}Add
      </GatedButton>
      <Button type="button" variant="ghost" size="lg" className="h-9.5 text-link" onClick={onMore}>
        More options
      </Button>
    </form>
  );
}

function completeReason(t: Task): string | null {
  if (t.status === "Completed") return "Completed tasks are final.";
  if (t.status === "Cancelled") return "Cancelled tasks are final.";
  if (!t.can_progress) return "Only the assignee or whoever assigned the task can complete it.";
  return null;
}

function TaskRow({ task: t, onOpen }: { task: Task; onOpen: () => void }) {
  const update = useUpdateTask();
  const banner = usePageBanner();
  const reasonId = React.useId();
  const reason = completeReason(t);
  const done = t.status === "Completed";
  const closed = done || t.status === "Cancelled";

  const complete = () =>
    update.mutate(
      { id: t.id, status: "Completed" },
      {
        onSuccess: () => banner.showSuccess(`${t.code} completed.`),
        onError: (err) => banner.showError(err instanceof ApiError ? err.message : "Could not complete the task."),
      }
    );

  const due = t.is_overdue
    ? `Overdue · ${formatDayMonYear(t.due_date)}`
    : done && t.completed_at
      ? `Done · ${formatDayMonYear(t.completed_at)}`
      : formatDayMonYear(t.due_date);

  return (
    <li className={cn("flex items-center gap-3 border-t border-line-soft px-3 py-2.5 first:border-t-0", t.is_overdue ? "bg-danger-wash" : "bg-surface")}>
      <span title={reason ?? undefined} className="flex flex-none">
        <input
          type="checkbox"
          aria-label={`Complete ${t.title}`}
          aria-describedby={reason ? reasonId : undefined}
          checked={done}
          disabled={!!reason || update.isPending}
          onChange={complete}
          className="size-4.5 accent-brand disabled:cursor-not-allowed"
        />
        {reason ? <span id={reasonId} className="sr-only">{reason}</span> : null}
      </span>
      <button type="button" onClick={onOpen} className="min-w-0 flex-1 text-left">
        <span className={cn("block truncate text-sm font-semibold", closed ? "text-ink-muted line-through" : "text-ink")}>{t.title}</span>
        <span className="flex flex-wrap gap-x-2.5 text-xs text-ink-muted">
          <span>{t.assignee_name}</span>
          <span className="font-mono text-[11px]">{t.code}</span>
        </span>
      </button>
      {t.status === "In Progress" ? <StatusBadge value={t.status} /> : null}
      <span className={cn("w-36 flex-none text-right text-[13px] tabular-nums", t.is_overdue ? "font-bold text-danger" : "font-medium text-ink-body")}>{due}</span>
    </li>
  );
}
