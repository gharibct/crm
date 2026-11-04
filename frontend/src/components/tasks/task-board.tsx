"use client";

import * as React from "react";
import Link from "next/link";
import { Pencil } from "lucide-react";

import { EmptyState } from "@/components/forms/empty-state";
import { ButtonSpinner } from "@/components/forms/form-primitives";
import { GatedButton } from "@/components/forms/gated-button";
import { StatusBadge } from "@/components/forms/status-badge";
import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { UrlFilter } from "@/hooks/use-url-filter";
import { ApiError } from "@/lib/api/client";
import { todayIso } from "@/lib/api/config";
import { useTask, useTaskFeed, useTaskGroups, useUpdateTask, type Task } from "@/lib/api/engagement";
import { formatDayMonYear, formatWeekdayDayMon } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";
import { taskEditBlock } from "./task-actions";
import { TaskFormDrawer } from "./task-form-drawer";

// Review T3 (design sales-activities-tasks/Tasks): open tasks grouped Overdue / Today / Later,
// then Completed and cancelled (only when asked for). Group counts come from /tasks/groups;
// rows are paged on the server ("Show more"), open ones by due date so the groups stay in order.

const OPEN_PAGE = 50;
const CLOSED_PAGE = 25;

type GroupKey = "overdue" | "today" | "later";

function groupOf(t: Task, today: string): GroupKey {
  if (t.is_overdue) return "overdue";
  return t.due_date === today ? "today" : "later";
}

function daysUntil(due: string, today: string): number {
  const [y1, m1, d1] = today.split("-").map(Number);
  const [y2, m2, d2] = due.split("-").map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000);
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function TaskBoard({
  filter,
  showClosed,
  onShowClosed,
  laterLabel = "Later",
  emptyText,
  openId,
}: {
  filter: UrlFilter;
  showClosed: boolean;
  onShowClosed: () => void;
  laterLabel?: string;
  emptyText: string;
  openId?: string;
}) {
  const groups = useTaskGroups(filter);
  const open = useTaskFeed(filter, "open", OPEN_PAGE);
  const closed = useTaskFeed(filter, "closed", CLOSED_PAGE, showClosed);
  const [selected, setSelected] = React.useState<Task | null>(null);
  // Notification links (?open=<id>) open that task once.
  const linked = useTask(openId && !selected ? openId : null);
  const [dismissedLink, setDismissedLink] = React.useState(false);
  const current = selected ?? (!dismissedLink ? (linked.data ?? null) : null);

  const drawer = (
    <TaskFormDrawer
      open={!!current}
      task={current}
      onClose={() => {
        setSelected(null);
        setDismissedLink(true);
      }}
    />
  );
  if (open.isLoading || groups.isLoading) return <LoadingState />;
  if (open.isError) return <QueryErrorState error={open.error} onRetry={() => open.refetch()} />;
  if (groups.isError) return <QueryErrorState error={groups.error} onRetry={() => groups.refetch()} />;

  const counts = groups.data!;
  const today = todayIso();
  const openItems = open.data?.pages.flatMap((p) => p.items) ?? [];
  const openTotal = counts.overdue + counts.today + counts.later;
  const byGroup: Record<GroupKey, Task[]> = { overdue: [], today: [], later: [] };
  for (const t of openItems) byGroup[groupOf(t, today)].push(t);
  const labels: Record<GroupKey, string> = { overdue: "Overdue", today: "Today", later: laterLabel };
  const loadedOpen = openItems.length;
  const remainingOpen = (open.data?.pages.at(-1)?.total ?? 0) - loadedOpen;

  return (
    <div className="flex flex-col gap-4">
      {openTotal === 0 ? (
        <EmptyState>
          {emptyText}
          {counts.closed && !showClosed ? (
            <>
              {" "}
              <button type="button" className="font-semibold text-link hover:underline" onClick={onShowClosed}>
                Show {plural(counts.closed, "completed or cancelled task")}
              </button>
            </>
          ) : null}
        </EmptyState>
      ) : (
        (["overdue", "today", "later"] as const).map((g) =>
          counts[g] ? (
            <TaskGroup key={g} label={labels[g]} count={counts[g]} tone={g} tasks={byGroup[g]} today={today} onOpen={setSelected}
              // Rows not loaded yet sit below the list; say so rather than show an empty group.
              pending={byGroup[g].length < counts[g]}
            />
          ) : null
        )
      )}
      {open.hasNextPage ? (
        <div className="flex justify-center">
          <Button type="button" variant="outline" disabled={open.isFetchingNextPage} onClick={() => open.fetchNextPage()}>
            {open.isFetchingNextPage ? <ButtonSpinner /> : null}
            Show more · {Math.min(OPEN_PAGE, remainingOpen)} of {remainingOpen} left
          </Button>
        </div>
      ) : null}

      {showClosed && counts.closed ? (
        closed.isLoading ? (
          <LoadingState />
        ) : closed.isError ? (
          <QueryErrorState error={closed.error} onRetry={() => closed.refetch()} />
        ) : (
          <>
            <TaskGroup label="Completed and cancelled" count={counts.closed} tone="closed" tasks={closed.data?.pages.flatMap((p) => p.items) ?? []} today={today} onOpen={setSelected} />
            {closed.hasNextPage ? (
              <div className="flex justify-center">
                <Button type="button" variant="outline" disabled={closed.isFetchingNextPage} onClick={() => closed.fetchNextPage()}>
                  {closed.isFetchingNextPage ? <ButtonSpinner /> : null}
                  Show more completed and cancelled
                </Button>
              </div>
            ) : null}
          </>
        )
      ) : null}
      {drawer}
    </div>
  );
}

const HEAD_TONE = { overdue: "text-danger", today: "text-warning", later: "text-ink", closed: "text-ink-muted" } as const;

function TaskGroup({
  label,
  count,
  tone,
  tasks,
  today,
  onOpen,
  pending = false,
}: {
  label: string;
  count: number;
  tone: keyof typeof HEAD_TONE;
  tasks: Task[];
  today: string;
  onOpen: (t: Task) => void;
  pending?: boolean;
}) {
  return (
    <section aria-label={label}>
      <h2 className={cn("mb-1.5 text-xs font-bold tracking-wide uppercase", HEAD_TONE[tone])}>
        {label} <span className="ml-1 tabular-nums opacity-75">{count}</span>
      </h2>
      <ul className="overflow-hidden rounded-xl border border-line bg-surface">
        {tasks.map((t) => (
          <TaskRow key={t.id} task={t} today={today} onOpen={() => onOpen(t)} />
        ))}
        {pending ? (
          <li className="border-t border-line-soft px-3.5 py-2 text-xs text-ink-muted first:border-t-0">
            {count - tasks.length} more in this group: use Show more below.
          </li>
        ) : null}
      </ul>
    </section>
  );
}

function completeBlock(t: Task): string | null {
  if (t.status === "Completed") return "Completed tasks are final.";
  if (t.status === "Cancelled") return "Cancelled tasks are final.";
  if (!t.can_progress) return "Only the assignee or whoever assigned it can complete this task.";
  return null;
}

function TaskRow({ task: t, today, onOpen }: { task: Task; today: string; onOpen: () => void }) {
  const update = useUpdateTask();
  const banner = usePageBanner();
  const block = completeBlock(t);
  const closed = t.status === "Completed" || t.status === "Cancelled";
  const n = daysUntil(t.due_date, today);
  const rel = closed
    ? t.completed_at
      ? `Done ${formatDayMonYear(t.completed_at)}`
      : ""
    : t.days_overdue
      ? `${plural(t.days_overdue, "day")} overdue`
      : n === 0
        ? "Today"
        : `In ${plural(n, "day")}`;
  // initiative_label / source_activity_label are "<code> · <name>"; the activity's code finds it on /activities.
  const activityCode = t.source_activity_label.split(" · ")[0];

  const complete = () =>
    update.mutate(
      { id: t.id, status: "Completed" },
      {
        onSuccess: () => banner.showSuccess(`${t.code} completed.`),
        onError: (err) => banner.showError(err instanceof ApiError ? err.message : "Could not complete the task."),
      }
    );

  return (
    <li
      className={cn(
        "grid grid-cols-[20px_minmax(0,1fr)] items-center gap-x-3 gap-y-1 border-t border-line-soft px-3.5 py-2.5 first:border-t-0 md:grid-cols-[20px_minmax(0,2fr)_minmax(0,1fr)_110px_120px_36px]",
        t.is_overdue && "bg-danger-wash"
      )}
    >
      <span title={block ?? "Mark complete"} className="flex">
        <Checkbox
          checked={t.status === "Completed"}
          disabled={!!block || update.isPending}
          aria-label={`Mark ${t.title} complete`}
          aria-describedby={block ? `${t.id}-why` : undefined}
          onCheckedChange={(v) => (v === true ? complete() : undefined)}
        />
        {block ? <span id={`${t.id}-why`} className="sr-only">{block}</span> : null}
      </span>
      <div className="min-w-0">
        <button type="button" onClick={onOpen} className={cn("text-left font-semibold hover:underline", closed ? "text-ink-muted line-through" : "text-ink")}>
          {t.title}
        </button>
        <span className="ml-2 font-mono text-[11px] text-ink-muted">{t.code}</span>
        <div className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5 text-xs">
          {t.initiative_id ? (
            <Link href={`/initiatives/${t.initiative_id}`} className="font-semibold text-link hover:underline">{t.initiative_label}</Link>
          ) : t.account_id ? (
            <Link href={`/accounts/${t.account_id}`} className="font-semibold text-link hover:underline">{t.account_name}</Link>
          ) : null}
          {t.source_activity_id ? (
            <Link href={`/activities?search=${encodeURIComponent(activityCode)}&period=all&who=all`} title={t.source_activity_label} className="text-link hover:underline">
              from {activityCode}
            </Link>
          ) : null}
          {t.parent_task_id ? (
            <Link href={`/tasks?view=all&closed=1&open=${t.parent_task_id}`} title={t.parent_task_label} className="text-link hover:underline">
              sub-task of {t.parent_task_label.split(" · ")[0]}
            </Link>
          ) : null}
        </div>
      </div>
      <div className="col-start-2 text-sm md:col-start-auto">
        <span className="text-ink-body">{t.assignee_name}</span>
        <span className="ml-1.5 text-xs text-ink-muted">by {t.assigned_by_name}</span>
      </div>
      <div className="col-start-2 md:col-start-auto">
        <StatusBadge value={t.status} />
      </div>
      <div className={cn("col-start-2 text-sm tabular-nums md:col-start-auto md:text-right", t.is_overdue ? "font-bold text-danger" : n === 0 && !closed ? "font-bold text-warning" : "text-ink-body")}>
        {formatWeekdayDayMon(t.due_date)}
        {rel ? <div className="text-xs font-semibold">{rel}</div> : null}
      </div>
      <div className="col-start-2 md:col-start-auto md:text-right">
        <GatedButton reason={taskEditBlock(t)} variant="ghost" size="icon" aria-label={`Edit ${t.title}`} title={`Edit ${t.title}`} onClick={onOpen}>
          <Pencil className="size-4" />
        </GatedButton>
      </div>
    </li>
  );
}
