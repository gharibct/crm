"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import { Plus } from "lucide-react";

import { FilterToolbar, SearchFilter } from "@/components/forms/filter-toolbar";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { LoadingState, PageShell, ScreenState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useUrlFilter, type UrlFilter } from "@/hooks/use-url-filter";
import { ASSIGNING_ROLES } from "@/lib/api/auth";
import { useTaskSummary, type TaskSummary } from "@/lib/api/engagement";
import { cn } from "@/lib/utils";
import { useRole } from "@/stores/session";
import { TaskBoard } from "./task-board";
import { TaskFormDrawer } from "./task-form-drawer";
import { TaskQuickAdd } from "./task-quick-add";

// Tasks page (review T1-T4, design sales-activities-tasks/Tasks). The five tiles are the view
// switch (counts from /tasks/summary, open tasks within the caller's scope); `closed=1` adds the
// Completed and cancelled group. Everything is in the URL and filtered on the server.

type ViewKey = "mine" | "given" | "team_overdue" | "week" | "all";
const VIEW_KEYS: ViewKey[] = ["mine", "given", "team_overdue", "week", "all"];

// Views of the previous Tasks page (bookmarks, remembered choices) -> today's tiles.
const LEGACY: Record<string, UrlFilter> = {
  mine_open: { view: "mine" },
  assigned: { view: "given" },
  overdue: { view: "team_overdue" },
  open: { view: "all" },
  done: { view: "all", closed: "1" },
};

const FILTER_KEYS = ["search", "assignee_id", "source_activity_id", "status", "due_from", "due_to", "overdue"] as const;
const VIEW_KEY = "crm.tasks.view";

function rememberedView(): ViewKey | null {
  try {
    const v = window.localStorage.getItem(VIEW_KEY) ?? "";
    const mapped = LEGACY[v]?.view ?? v;
    return VIEW_KEYS.includes(mapped as ViewKey) ? (mapped as ViewKey) : null;
  } catch {
    return null;
  }
}

/** Decision 2026-11-04 (review T1, docs/REQUIREMENTS.md "Default view on Tasks"). */
function defaultView(manager: boolean, s: TaskSummary): { start: UrlFilter; note: string } {
  if (manager) {
    return s.overdue > 0
      ? { start: { view: "team_overdue" }, note: s.my_open ? "" : "Opened on Team overdue because you have no open tasks of your own." }
      : { start: { view: "mine" }, note: "" };
  }
  // "All my tasks": My open tasks with the completed and cancelled ones shown.
  return s.my_open > 0 ? { start: { view: "mine" }, note: "" } : { start: { view: "mine", closed: "1" }, note: "You have no open tasks; showing the ones you've finished." };
}

export function TasksView() {
  const role = useRole();
  const params = useSearchParams();
  const urlView = params.get("view");
  const summary = useTaskSummary();
  if (urlView) {
    const legacy = LEGACY[urlView];
    return <TasksScreen start={legacy ?? { view: VIEW_KEYS.includes(urlView as ViewKey) ? urlView : "all" }} />;
  }
  if (summary.isLoading || !role) return <ScreenState><LoadingState /></ScreenState>;
  const remembered = rememberedView();
  if (remembered) return <TasksScreen start={{ view: remembered }} />;
  const { start, note } = summary.data ? defaultView(ASSIGNING_ROLES.includes(role), summary.data) : { start: { view: "mine" }, note: "" };
  return <TasksScreen start={start} note={note} />;
}

function TasksScreen({ start, note = "" }: { start: UrlFilter; note?: string }) {
  const { filter: raw, setFilter, patch } = useUrlFilter(start);
  // Legacy view values in the URL map onto the tiles (the backend accepts both).
  const filter = LEGACY[raw.view] ? { ...raw, ...LEGACY[raw.view] } : raw;
  const view = (VIEW_KEYS.includes(filter.view as ViewKey) ? filter.view : "all") as ViewKey;
  const summary = useTaskSummary();
  const [creating, setCreating] = React.useState(false);
  const [noteVisible, setNoteVisible] = React.useState(!!note);
  const showClosed = filter.closed === "1";

  const pickView = (v: ViewKey) => {
    try {
      window.localStorage.setItem(VIEW_KEY, v);
    } catch {
      // Remembering the view is a convenience only.
    }
    setNoteVisible(false);
    patch({ view: v });
  };

  const s = summary.data;
  const tiles: { key: ViewKey; label: string; count?: number; sub: string; alert?: boolean }[] = [
    { key: "mine", label: "My open tasks", count: s?.my_open, sub: s ? (s.my_open ? (s.my_overdue ? `${s.my_overdue} overdue` : "None overdue") : "Nothing assigned to you") : "" },
    { key: "given", label: "Assigned by me", count: s?.given_open, sub: "Open tasks you gave others" },
    { key: "team_overdue", label: "Team overdue", count: s?.overdue, sub: s ? (s.overdue ? `Visible to you · oldest ${s.oldest_overdue_days} days` : "Nothing overdue") : "", alert: !!s?.overdue },
    { key: "week", label: "Due this week", count: s?.due_this_week, sub: "Today to Sunday" },
    { key: "all", label: "All open", count: s?.open, sub: s ? `${s.completed_30d} completed in 30 days` : "" },
  ];
  const empty: Record<ViewKey, string> = {
    mine: "Nothing open is assigned to you.",
    given: "You haven't given anyone an open task.",
    team_overdue: "Nothing is overdue.",
    week: "Nothing is due between today and Sunday.",
    all: "No open tasks match.",
  };

  return (
    <PageShell
      crumbs={[{ label: "Sales" }, { label: "Tasks" }]}
      title="Tasks"
      subtitle="Follow-ups for anyone: Sales, Presales, Delivery, Finance, Legal."
      actions={
        <Button onClick={() => setCreating(true)}>
          <Plus className="size-4" /> New task
        </Button>
      }
    >
      <div className="flex flex-col gap-3.5">
        {summary.isError ? <QueryErrorState error={summary.error} onRetry={() => summary.refetch()} /> : null}
        <div role="tablist" aria-label="Task views" className="grid grid-cols-2 gap-2.5 md:grid-cols-3 xl:grid-cols-5">
          {tiles.map((t) => {
            const on = view === t.key;
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => pickView(t.key)}
                className={cn(
                  "flex flex-col gap-0.5 rounded-[10px] px-3.5 py-3 text-left transition-colors",
                  on ? "border-2 border-brand bg-surface" : t.alert ? "border border-danger-soft bg-danger-wash hover:border-danger" : "border border-line bg-surface hover:border-field-hover-border"
                )}
              >
                <span className="text-xs font-semibold tracking-wide text-ink-muted uppercase">{t.label}</span>
                <span className={cn("text-[22px] leading-tight font-bold tabular-nums", t.alert ? "text-danger" : "text-ink")}>{t.count ?? "–"}</span>
                <span className="truncate text-xs text-ink-muted">{t.sub || " "}</span>
              </button>
            );
          })}
        </div>
        {noteVisible && note ? <p className="text-sm text-ink-muted">{note}</p> : null}

        <TaskQuickAdd />

        <FilterToolbar className="mb-0" active={FILTER_KEYS.some((k) => !!filter[k])} onReset={() => setFilter({ view, closed: filter.closed ?? "" })}>
          <SearchFilter aria-label="Search tasks" placeholder="Search title or number…" value={filter.search ?? ""} onChange={(e) => patch({ search: e.target.value })} />
          <div className="w-52">
            <ResourcePicker className="h-9 text-sm" value={filter.assignee_id || null} onChange={(id) => patch({ assignee_id: id ?? "" })} placeholder="Assignee [All]" activeOnly={false} />
          </div>
          <label className="flex items-center gap-2 text-sm text-ink-body">
            {/* "0", not empty: an empty value would fall back to a default that may be "1". */}
            <Checkbox checked={showClosed} onCheckedChange={(v) => patch({ closed: v === true ? "1" : "0" })} />
            Show completed and cancelled
          </label>
        </FilterToolbar>

        <TaskBoard
          filter={{ ...filter, view }}
          showClosed={showClosed}
          onShowClosed={() => patch({ closed: "1" })}
          laterLabel={view === "week" ? "Later this week" : "Later"}
          emptyText={empty[view]}
          openId={filter.open}
        />
      </div>
      <TaskFormDrawer open={creating} task={null} onClose={() => setCreating(false)} />
    </PageShell>
  );
}
