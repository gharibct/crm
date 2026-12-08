"use client";

import * as React from "react";
import Link from "next/link";

import { ExportButton } from "@/components/forms/export-button";
import { Empty, Pager, Person, ROW, SortTh, TD, plural } from "@/components/shared/glass-kit";
import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Checkbox } from "@/components/ui/checkbox";
import type { UrlFilter } from "@/hooks/use-url-filter";
import { ApiError } from "@/lib/api/client";
import { todayIso } from "@/lib/api/config";
import { fetchAllTasks, recordHref, useTask, useTaskGroups, useTasks, useUpdateTask, type Task, type TaskSort } from "@/lib/api/engagement";
import { formatDayMonYear } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";
import { useSession } from "@/stores/session";
import { TASK_EXPORT_COLUMNS } from "./task-actions";
import { TaskFormDrawer } from "./task-form-drawer";
import { TaskStatusChip } from "./task-status-chip";

// Tasks page table (UX blue-glass redesign, tasks.html): fixed layout, 64px rows, sortable headers (task, assigned
// to, status, due; due by default, so overdue comes first), 10 per page on the server. Open tasks come first, then
// completed and cancelled ones when "Show completed and cancelled" is on. Overdue tasks show red text only.

const PER_PAGE = 10;

function daysUntil(due: string, today: string): number {
  const [y1, m1, d1] = today.split("-").map(Number);
  const [y2, m2, d2] = due.split("-").map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000);
}

export function TaskTable({
  filter,
  showClosed,
  sort,
  onSort,
  onShowClosed,
  emptyText,
  openId,
  header,
}: {
  /** Title row inside the card (record tabs); the Tasks page has none. */
  header?: React.ReactNode;
  filter: UrlFilter;
  showClosed: boolean;
  sort: TaskSort;
  onSort: (sort: TaskSort) => void;
  onShowClosed: () => void;
  emptyText: string;
  openId?: string;
}) {
  const api = { ...filter, sort, state: showClosed ? "" : "open" };
  const pageKey = JSON.stringify(api);
  const [paging, setPaging] = React.useState({ key: pageKey, skip: 0 });
  const skip = paging.key === pageKey ? paging.skip : 0;
  const list = useTasks(api, skip, PER_PAGE);
  // Closed count for the empty state's "Show N completed or cancelled tasks".
  const groups = useTaskGroups(filter);
  const [selected, setSelected] = React.useState<Task | null>(null);
  // Notification links (?open=<id>) open that task once.
  const linked = useTask(openId && !selected ? openId : null);
  const [dismissedLink, setDismissedLink] = React.useState(false);
  const current = selected ?? (!dismissedLink ? (linked.data ?? null) : null);
  const me = useSession((s) => s.user?.id);
  const today = todayIso();

  const th = (label: string, key: TaskSort) => <SortTh label={label} active={sort === key} onSort={() => onSort(key)} />;
  const closedCount = groups.data?.closed ?? 0;

  return (
    <section aria-label="Tasks" className="rounded-card border border-glass-line bg-glass-card pt-4 pb-4 shadow-card backdrop-blur-[var(--blur-card)] sm:pt-5">
      <div className="mb-3 flex flex-wrap items-start justify-end gap-3 px-5 sm:px-6">
        {header ? <div className="min-w-0 flex-1">{header}</div> : null}
        <ExportButton size="sm" title="Tasks" columns={TASK_EXPORT_COLUMNS} rows={() => fetchAllTasks(api)} disabled={!list.data?.total} />
      </div>
      {list.isLoading ? (
        <LoadingState />
      ) : list.isError ? (
        <div className="p-5">
          <QueryErrorState error={list.error} onRetry={() => list.refetch()} />
        </div>
      ) : !list.data?.items.length ? (
        <Empty title="No tasks here">
          {emptyText}
          {closedCount && !showClosed ? (
            <>
              {" "}
              <button type="button" className="font-medium text-link hover:underline" onClick={onShowClosed}>
                Show {plural(closedCount, "completed or cancelled task")}
              </button>
            </>
          ) : null}
        </Empty>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] table-fixed border-collapse text-sm">
              <colgroup>
                <col className="w-[38%] md:w-[48%]" />
                <col className="w-[24%]" />
                <col className="w-[12%]" />
                <col className="w-[16%]" />
              </colgroup>
              <thead className="border-b border-line">
                <tr>
                  {th("Task", "title")}
                  {th("Assigned to", "assignee")}
                  {th("Status", "status")}
                  {th("Due", "due")}
                </tr>
              </thead>
              <tbody>
                {list.data.items.map((t) => (
                  <TaskRow key={t.id} task={t} today={today} me={me} onOpen={() => setSelected(t)} />
                ))}
              </tbody>
            </table>
          </div>
          <Pager skip={skip} limit={PER_PAGE} total={list.data.total} onPage={(next) => setPaging({ key: pageKey, skip: next })} />
        </>
      )}
      <TaskFormDrawer
        open={!!current}
        task={current}
        onClose={() => {
          setSelected(null);
          setDismissedLink(true);
        }}
      />
    </section>
  );
}

function completeBlock(t: Task): string | null {
  if (t.locked_reason) return t.locked_reason;
  if (t.status === "Completed") return "Completed tasks are final.";
  if (t.status === "Cancelled") return "Cancelled tasks are final.";
  if (!t.can_progress) return "Only the assignee or whoever assigned it can complete this task.";
  return null;
}

function TaskRow({ task: t, today, me, onOpen }: { task: Task; today: string; me?: string; onOpen: () => void }) {
  const update = useUpdateTask();
  const banner = usePageBanner();
  const block = completeBlock(t);
  const closed = t.status === "Completed" || t.status === "Cancelled";
  const n = daysUntil(t.due_date, today);
  const rel = closed
    ? t.status === "Completed" && t.completed_at
      ? `Done ${formatDayMonYear(t.completed_at)}`
      : "Cancelled"
    : t.days_overdue
      ? `${plural(t.days_overdue, "day")} overdue`
      : n === 0
        ? "Today"
        : `In ${plural(n, "day")}`;
  // record_label / source_activity_label are "<code> · <name>"; the activity's code finds it on /activities.
  const opportunityName = t.record_label.split(" · ").slice(1).join(" · ") || t.record_label;
  const activityCode = t.source_activity_label.split(" · ")[0];

  const complete = () =>
    update.mutate(
      { id: t.id, status: "Completed" },
      {
        onSuccess: () => banner.showSuccess(`${t.code} completed.`),
        onError: (err) => banner.showError(err instanceof ApiError ? err.message : "Could not complete the task."),
      },
    );

  // UX DESIGN.md: the whole row opens the task (click or Enter), no pencil column; the checkbox and the links
  // inside keep their own action.
  const ownAction = (e: React.SyntheticEvent) => (e.target as Element).closest("a, button, input, [role=checkbox]") !== null;
  return (
    <tr
      tabIndex={0}
      aria-label={`Open ${t.title}`}
      onClick={(e) => !ownAction(e) && onOpen()}
      onKeyDown={(e) => e.key === "Enter" && e.target === e.currentTarget && onOpen()}
      className={ROW}
    >
      <td className={cn(TD, "h-16 py-2.5")}>
        <div className="grid grid-cols-[16px_minmax(0,1fr)] items-center gap-3">
          <span title={block ?? "Mark complete"} className="flex">
            <Checkbox
              checked={t.status === "Completed"}
              disabled={!!block || update.isPending}
              aria-label={`Mark ${t.title} complete${block ? ` (${block})` : ""}`}
              onCheckedChange={(v) => (v === true ? complete() : undefined)}
            />
          </span>
          <div className="min-w-0">
            <div className={cn("truncate", closed ? "text-ink-muted line-through" : "font-medium text-ink")}>{t.title}</div>
            <div className="mt-0.5 truncate text-xs text-ink-muted">
              {t.code}
              {recordHref(t) ? (
                <>
                  {" · "}
                  <Link href={recordHref(t)!} title={t.record_label} className="text-link">
                    {opportunityName}
                  </Link>
                </>
              ) : t.account_id ? (
                <>
                  {" · "}
                  <Link href={`/accounts/${t.account_id}`} className="text-link">
                    {t.account_name}
                  </Link>
                </>
              ) : null}
              {t.source_activity_id ? (
                <>
                  {" · "}
                  <Link href={`/activities?search=${encodeURIComponent(activityCode)}&period=all&who=all`} title={t.source_activity_label} className="text-link">
                    from {activityCode}
                  </Link>
                </>
              ) : null}
              {t.parent_task_id ? (
                <>
                  {" · "}
                  <Link href={`/tasks?view=all&closed=1&open=${t.parent_task_id}`} title={t.parent_task_label} className="text-link">
                    sub-task of {t.parent_task_label.split(" · ")[0]}
                  </Link>
                </>
              ) : null}
            </div>
          </div>
        </div>
      </td>
      <td className={cn(TD, "h-16 py-2.5")}>
        <Person name={t.assignee_name} sub={`by ${t.assigned_by === me ? "you" : t.assigned_by_name}`} />
      </td>
      <td className={cn(TD, "h-16 py-2.5")}>
        <TaskStatusChip status={t.status} />
      </td>
      <td className={cn(TD, "h-16 py-2.5 tabular-nums")}>
        <div className={cn(t.is_overdue ? "text-danger" : !closed && n === 0 ? "text-warning" : "text-ink-body")}>{formatDayMonYear(t.due_date)}</div>
        <div className={cn("mt-0.5 text-xs", t.is_overdue ? "text-danger" : "text-ink-muted")}>{rel}</div>
      </td>
    </tr>
  );
}
