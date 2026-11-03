"use client";

import { FilterToolbar, SearchFilter, SelectFilter } from "@/components/forms/filter-toolbar";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { KpiRow, KpiTile, PageShell, QuickViews } from "@/components/shared/page-shell";
import { Input } from "@/components/ui/input";
import { useUrlFilter } from "@/hooks/use-url-filter";
import { TASK_STATUSES, useTaskSummary, type TaskView } from "@/lib/api/engagement";
import { TaskList } from "./task-list";

// "all" is kept in the URL (an empty value would fall back to the default view); the backend ignores it.
const VIEWS: { value: TaskView; label: string }[] = [
  { value: "mine", label: "Assigned to me" },
  { value: "assigned", label: "Assigned by me" },
  { value: "open", label: "Open" },
  { value: "overdue", label: "Overdue" },
  { value: "done", label: "Completed / cancelled" },
  { value: "", label: "All" },
];

// Filters cleared by Reset; the quick view ("view") is kept.
const FILTER_KEYS = ["search", "status", "assignee_id", "due_from", "due_to", "overdue"] as const;

export function TasksView() {
  const { filter, setFilter, patch } = useUrlFilter({ view: "mine" });
  const summary = useTaskSummary().data;
  return (
    <PageShell crumbs={[{ label: "Sales" }, { label: "Tasks" }]} title="Tasks" subtitle="Follow-up actions across Sales, Presales, Delivery, Finance, Legal and other functions.">
      {summary ? (
        <KpiRow>
          <KpiTile tone="blue" label="My open tasks" value={summary.my_open} onClick={() => patch({ view: "mine" })} />
          <KpiTile tone="red" label="My overdue" value={summary.my_overdue} onClick={() => patch({ view: "mine", overdue: "true" })} />
          <KpiTile tone="amber" label="Overdue (visible to me)" value={summary.overdue} onClick={() => patch({ view: "overdue", overdue: "" })} />
          <KpiTile tone="green" label="Completed (30 days)" value={summary.completed_30d} />
        </KpiRow>
      ) : null}
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <QuickViews options={VIEWS.map((v) => ({ value: v.value || "all", label: v.label }))} value={filter.view || "all"} onChange={(v) => patch({ view: v, overdue: "" })} />
      </div>
      <FilterToolbar active={FILTER_KEYS.some((k) => !!filter[k])} onReset={() => setFilter({ view: filter.view })}>
        <SearchFilter aria-label="Search" placeholder="Search title or number…" value={filter.search ?? ""} onChange={(e) => patch({ search: e.target.value })} />
        <SelectFilter aria-label="Status" value={filter.status ?? ""} onChange={(e) => patch({ status: e.target.value })}>
          <option value="">Status [All]</option>
          {TASK_STATUSES.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </SelectFilter>
        <div className="w-52">
          <ResourcePicker className="h-9 text-sm" value={filter.assignee_id || null} onChange={(id) => patch({ assignee_id: id ?? "" })} placeholder="Assignee [All]" activeOnly={false} />
        </div>
        <Input aria-label="Due from" title="Due from" type="date" className="h-9 w-40 text-sm" value={filter.due_from ?? ""} onChange={(e) => patch({ due_from: e.target.value })} />
        <Input aria-label="Due to" title="Due to" type="date" className="h-9 w-40 text-sm" value={filter.due_to ?? ""} onChange={(e) => patch({ due_to: e.target.value })} />
      </FilterToolbar>
      <TaskList filter={filter} openId={filter.open} />
    </PageShell>
  );
}
