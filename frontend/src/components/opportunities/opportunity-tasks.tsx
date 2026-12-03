"use client";

import * as React from "react";
import Link from "next/link";

import { ButtonSpinner } from "@/components/forms/form-primitives";
import { GatedButton } from "@/components/forms/gated-button";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { StatusBadge } from "@/components/forms/status-badge";
import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { TaskFormDrawer } from "@/components/tasks/task-form-drawer";
import { Input } from "@/components/ui/input";
import { ApiError } from "@/lib/api/client";
import { todayIso } from "@/lib/api/config";
import { useCreateTask, useTasks, useUpdateTask, type Task } from "@/lib/api/engagement";
import type { Opportunity } from "@/lib/api/opportunities";
import { formatDayMonYear } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";
import { useSession } from "@/stores/session";

// Tasks tab of the opportunity record (UX redesign `.tk-form` / `.tk`): quick add, then the
// opportunity's tasks grouped Overdue / Due this week / Later / Completed / Cancelled.
// The list is what the caller may see (task scope: assignee, assigner, creator, a
// manager's team); one opportunity's tasks fit in one page, so grouping is done here.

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

/** `lockReason`: why no task can be added (closed won / lost, decision 2026-12-03); existing tasks can still be closed. */
export function OpportunityTasks({ si, lockReason = null }: { si: Opportunity; lockReason?: string | null }) {
  const list = useTasks({ opportunity_id: si.id, view: "all" }, 0, LIMIT);
  const [opened, setOpened] = React.useState<Task | null>(null);
  const [creatingFull, setCreatingFull] = React.useState(false);
  const label = `${si.code} · ${si.name}`;

  const tasks = list.data?.items ?? [];
  const openCount = tasks.filter((t) => t.status === "Not Started" || t.status === "In Progress").length;
  const overdue = tasks.filter((t) => t.is_overdue).length;

  return (
    <section aria-label="Tasks" className="flex flex-col gap-4 rounded-card border border-glass-line bg-glass-card p-5 shadow-card backdrop-blur-[var(--blur-card)] sm:p-6">
      <div>
        <h2 className="text-md font-semibold text-ink">Tasks</h2>
        {list.data ? (
          <p className="mt-1 text-xs text-ink-muted tabular-nums">
            {openCount} open{overdue ? ` · ${overdue} overdue` : ""} · tasks here also appear in each assignee’s{" "}
            <Link href="/tasks" className="text-link hover:underline">
              Tasks
            </Link>{" "}
            list
          </p>
        ) : null}
      </div>

      <QuickAdd si={si} lockReason={lockReason} onMore={() => setCreatingFull(true)} />

      {list.isLoading ? (
        <LoadingState />
      ) : list.isError ? (
        <QueryErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : tasks.length === 0 ? (
        <div className="px-3 py-7 text-center text-sm text-ink-muted">
          <b className="mb-1 block font-medium text-ink-body">No tasks yet</b>
          Add one above.
        </div>
      ) : (
        <>
          {groupTasks(tasks).map((g) => (
            <div key={g.key}>
              <div className={cn("mb-1 flex items-baseline gap-2 text-sm font-semibold", g.tone)}>
                {g.label} <small className="text-xs font-medium text-ink-muted tabular-nums">{g.items.length}</small>
              </div>
              <ul>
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
        preset={creatingFull ? { opportunity_id: si.id, record_label: label } : undefined}
        onClose={() => {
          setCreatingFull(false);
          setOpened(null);
        }}
      />
    </section>
  );
}

function QuickAdd({ si, lockReason, onMore }: { si: Opportunity; lockReason: string | null; onMore: () => void }) {
  const me = useSession((s) => s.user);
  const create = useCreateTask();
  const banner = usePageBanner();
  const [title, setTitle] = React.useState("");
  const [due, setDue] = React.useState("");
  const [assignee, setAssignee] = React.useState<string | null>(me?.id ?? null);

  const missing = [!title.trim() && "a title", !due && "a due date", !assignee && "an assignee"].filter(Boolean);
  const reason = lockReason ?? (missing.length ? `Enter ${missing.join(", ")} first.` : null);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (reason || !assignee) return;
    create.mutate(
      { title: title.trim(), opportunity_id: si.id, assignee_id: assignee, due_date: due },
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
      className="grid items-center gap-2 rounded-tile bg-field-disabled-bg p-3 sm:grid-cols-[minmax(0,1fr)_170px_200px_auto_auto]"
    >
      <label className="sr-only" htmlFor={`task-title-${si.id}`}>New task</label>
      <Input
        id={`task-title-${si.id}`}
        className="h-10 text-sm"
        placeholder="Add a task, e.g. Send kick-off invite"
        value={title}
        disabled={!!lockReason}
        maxLength={200}
        onChange={(e) => setTitle(e.target.value)}
      />
      <label className="sr-only" htmlFor={`task-due-${si.id}`}>Due date</label>
      <Input id={`task-due-${si.id}`} type="date" className="h-10 text-sm" disabled={!!lockReason} value={due} onChange={(e) => setDue(e.target.value)} />
      <div>
        <label className="sr-only" htmlFor={`task-assignee-${si.id}`}>Assignee</label>
        <ResourcePicker
          id={`task-assignee-${si.id}`}
          value={assignee}
          onChange={setAssignee}
          initialLabel={assignee === me?.id ? me?.full_name : undefined}
          placeholder="Assignee"
          disabled={!!lockReason}
          className="h-10 text-sm"
        />
      </div>
      <GatedButton type="submit" reason={reason} className="h-10" disabled={create.isPending}>
        {create.isPending ? <ButtonSpinner /> : null}Add
      </GatedButton>
      <GatedButton type="button" variant="ghost" className="h-10" reason={lockReason} onClick={onMore}>
        More options
      </GatedButton>
    </form>
  );
}

function completeReason(t: Task): string | null {
  if (t.locked_reason) return t.locked_reason;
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
    <li className="flex items-center gap-3 border-t border-line py-3">
      <span title={reason ?? undefined} className="flex flex-none">
        <input
          type="checkbox"
          aria-label={`Complete ${t.title}`}
          aria-describedby={reason ? reasonId : undefined}
          checked={done}
          disabled={!!reason || update.isPending}
          onChange={complete}
          className="size-4 accent-forecast-commit disabled:cursor-not-allowed"
        />
        {reason ? <span id={reasonId} className="sr-only">{reason}</span> : null}
      </span>
      <button type="button" onClick={onOpen} className="min-w-0 flex-1 text-left">
        <span className={cn("block truncate text-sm", closed ? "font-normal text-ink-muted line-through" : "font-medium text-ink")}>{t.title}</span>
        <span className="flex flex-wrap gap-x-2.5 text-xs text-ink-muted">
          <span>{t.assignee_name}</span>
          <span className="font-mono text-2xs">{t.code}</span>
        </span>
      </button>
      {t.status === "In Progress" ? <StatusBadge value={t.status} /> : null}
      <small className={cn("w-36 flex-none text-right text-xs tabular-nums", t.is_overdue ? "font-medium text-danger" : "text-ink-muted")}>{due}</small>
    </li>
  );
}
