"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import { Plus, Search } from "lucide-react";

import { EmptyState } from "@/components/forms/empty-state";
import { PaginationBar } from "@/components/forms/pagination-bar";
import { KpiRow, KpiTile, LoadingState, PageShell, QuickViews } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useTaskSummary, useTasks, type Task, type TaskView } from "@/lib/api/engagement";
import { TaskFormDrawer } from "./task-form-drawer";
import { TaskRows } from "./task-list";

const PAGE_SIZE = 20;
const VIEWS: { value: Exclude<TaskView, "">; label: string }[] = [
  { value: "mine", label: "My open tasks" },
  { value: "assigned", label: "Assigned by me" },
  { value: "overdue", label: "Overdue" },
  { value: "week", label: "Due in 7 days" },
  { value: "open", label: "All open" },
  { value: "done", label: "Completed" },
];

export function TasksView() {
  const params = useSearchParams();
  const [view, setView] = React.useState<TaskView>(params.get("open") ? "" : "mine");
  const [search, setSearch] = React.useState("");
  const [skip, setSkip] = React.useState(0);
  const [drawer, setDrawer] = React.useState<{ open: boolean; task: Task | null }>({ open: false, task: null });
  const debounced = useDebouncedValue(search, 300);
  const summary = useTaskSummary();
  const list = useTasks({ view, search: debounced, skip, limit: PAGE_SIZE });
  const s = summary.data;

  // ?open=<id> (from a notification) opens that task once it is in the list.
  const openId = params.get("open");
  const [dismissedLinked, setDismissedLinked] = React.useState(false);
  const linked = !dismissedLinked && openId ? list.data?.items.find((t) => t.id === openId) : undefined;

  const pick = (v: TaskView) => {
    setView(v);
    setSkip(0);
  };

  return (
    <PageShell
      crumbs={[{ label: "Home", href: "/dashboard" }, { label: "Tasks" }]}
      title="Tasks"
      subtitle="Follow-ups across sales, presales, delivery, finance and legal. Overdue is worked out from the due date."
      actions={
        <Button onClick={() => setDrawer({ open: true, task: null })}>
          <Plus className="size-4" /> New task
        </Button>
      }
    >
      {s ? (
        <KpiRow>
          <KpiTile tone="blue" label="Open tasks" value={s.open} sub={`${s.in_progress} in progress`} onClick={() => pick("open")} />
          <KpiTile tone="red" label="Overdue" value={s.overdue} sub="Past due and not done" onClick={() => pick("overdue")} />
          <KpiTile tone="violet" label="Mine" value={s.my_open} sub={`${s.my_overdue} overdue`} onClick={() => pick("mine")} />
          <KpiTile tone="green" label="Completed (30 days)" value={s.completed_30d} onClick={() => pick("done")} />
        </KpiRow>
      ) : null}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <QuickViews options={VIEWS} value={view} onChange={pick} />
        <div className="relative w-64">
          <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
          <Input
            aria-label="Search tasks"
            placeholder="Search title…"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setSkip(0);
            }}
            className="h-11 pl-9"
          />
        </div>
      </div>
      {list.isError ? (
        <QueryErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : list.isPending ? (
        <LoadingState />
      ) : list.data.total === 0 ? (
        <EmptyState>No tasks in this view.</EmptyState>
      ) : (
        <>
          <TaskRows items={list.data.items} showContext onEdit={(t) => setDrawer({ open: true, task: t })} />
          <PaginationBar skip={skip} limit={PAGE_SIZE} total={list.data.total} onPageChange={setSkip} />
        </>
      )}
      <TaskFormDrawer
        open={drawer.open || !!linked}
        task={drawer.task ?? linked ?? null}
        onClose={() => {
          setDismissedLinked(true);
          setDrawer({ open: false, task: null });
        }}
      />
    </PageShell>
  );
}
