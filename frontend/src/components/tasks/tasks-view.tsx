"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import { Check, Plus } from "lucide-react";

import { FilterToolbar, SearchFilter } from "@/components/forms/filter-toolbar";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { LoadingState, ScreenState } from "@/components/shared/page-shell";
import { DashboardHeader } from "@/components/shared/page-header";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { useUrlFilter, type UrlFilter } from "@/hooks/use-url-filter";
import { useTaskSummary, type TaskSort, type TaskSummary } from "@/lib/api/engagement";
import { cn } from "@/lib/utils";
import { useSession } from "@/stores/session";
import { TaskFormDrawer } from "./task-form-drawer";
import { TaskTable } from "./task-table";

// Tasks page (UX blue-glass redesign, tasks.html; review T1-T4). Filter row (search, assignee, "Show completed and
// cancelled"), the five view tiles in one tinted card (counts from /tasks/summary, open tasks within the caller's
// scope), then one sorted, paged table. No quick-add row (the design dropped it: it couldn't link an account or
// opportunity); New task is the one way in. Everything is in the URL and filtered on the server.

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
  const user = useSession((s) => s.user);
  const params = useSearchParams();
  const urlView = params.get("view");
  const summary = useTaskSummary();
  if (urlView) {
    const legacy = LEGACY[urlView];
    return <TasksScreen start={legacy ?? { view: VIEW_KEYS.includes(urlView as ViewKey) ? urlView : "all" }} />;
  }
  if (summary.isLoading || !user) return <ScreenState><LoadingState /></ScreenState>;
  const remembered = rememberedView();
  if (remembered) return <TasksScreen start={{ view: remembered }} />;
  const { start, note } = summary.data ? defaultView(user.has_reportees, summary.data) : { start: { view: "mine" }, note: "" };
  return <TasksScreen start={start} note={note} />;
}

const SORTS: TaskSort[] = ["due", "title", "assignee", "status"];

function TasksScreen({ start, note = "" }: { start: UrlFilter; note?: string }) {
  const { filter: raw, setFilter, patch } = useUrlFilter(start);
  // Legacy view values in the URL map onto the tiles (the backend accepts both).
  const filter = LEGACY[raw.view] ? { ...raw, ...LEGACY[raw.view] } : raw;
  const view = (VIEW_KEYS.includes(filter.view as ViewKey) ? filter.view : "all") as ViewKey;
  const sort = (SORTS.includes(filter.sort as TaskSort) ? filter.sort : "due") as TaskSort;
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
  const tiles: { key: ViewKey; label: string; count?: number; sub: string; hot?: boolean }[] = [
    { key: "mine", label: "My open tasks", count: s?.my_open, sub: s ? (s.my_open ? (s.my_overdue ? `${s.my_overdue} overdue` : "None overdue") : "None assigned") : "" },
    { key: "given", label: "Assigned by me", count: s?.given_open, sub: "Given to others" },
    { key: "team_overdue", label: "Team overdue", count: s?.overdue, sub: s ? (s.overdue ? `Oldest ${s.oldest_overdue_days} days` : "Nothing overdue") : "", hot: !!s?.overdue },
    { key: "week", label: "Due this week", count: s?.due_this_week, sub: "Today to Sunday" },
    { key: "all", label: "All open", count: s?.open, sub: s ? `${s.completed_30d} done in 30 days` : "" },
  ];
  const empty: Record<ViewKey, string> = {
    mine: "Nothing open is assigned to you.",
    given: "You haven't given anyone an open task.",
    team_overdue: "Nothing is overdue.",
    week: "Nothing is due between today and Sunday.",
    all: "No open tasks match.",
  };

  return (
    <main className="min-w-0 flex-1 px-4 pb-10 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-[1400px]">
        <DashboardHeader
          eyebrow="Tasks"
          meta="Follow-ups for anyone: Sales, Presales, Delivery, Finance, Legal."
          actions={
            <Button onClick={() => setCreating(true)}>
              <Plus className="size-4" /> New task
            </Button>
          }
        />

        <FilterToolbar active={FILTER_KEYS.some((k) => !!filter[k])} onReset={() => setFilter({ view, closed: filter.closed ?? "", sort: filter.sort ?? "" })}>
          <SearchFilter aria-label="Search tasks" placeholder="Search title or number" value={filter.search ?? ""} onChange={(e) => patch({ search: e.target.value })} />
          <div className="w-52">
            <ResourcePicker className="h-10 rounded-pill text-sm" value={filter.assignee_id || null} onChange={(id) => patch({ assignee_id: id ?? "" })} placeholder="Assignee: All" />
          </div>
          <button
            type="button"
            aria-pressed={showClosed}
            // "0", not empty: an empty value would fall back to a default that may be "1".
            onClick={() => patch({ closed: showClosed ? "0" : "1" })}
            className={cn(
              "inline-flex h-10 items-center gap-2 rounded-pill border pr-3.5 pl-3 text-sm whitespace-nowrap text-ink shadow-card transition-colors hover:bg-surface",
              showClosed ? "border-forecast-commit bg-surface" : "border-surface bg-glass",
            )}
          >
            <i aria-hidden className={cn("grid size-4 place-items-center rounded-2xs border-[1.5px] text-white", showClosed ? "border-brand bg-brand" : "border-table-header-border")}>
              <Check className={cn("size-[11px]", !showClosed && "opacity-0")} strokeWidth={3} />
            </i>
            Show completed and cancelled
          </button>
        </FilterToolbar>

        <div className="flex flex-col gap-4">
          {summary.isError ? <QueryErrorState error={summary.error} onRetry={() => summary.refetch()} /> : null}
          <section
            role="tablist"
            aria-label="Task views"
            className="grid grid-cols-2 gap-1 rounded-card border border-glass-line bg-tint p-2 shadow-card sm:grid-cols-3 xl:grid-cols-5"
          >
            {tiles.map((t) => {
              const on = view === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  onClick={() => pickView(t.key)}
                  className={cn("flex min-w-0 flex-col gap-1 rounded-tile p-4 text-left transition-colors", on ? "bg-surface shadow-soft" : "hover:bg-brand-wash")}
                >
                  <span className="text-xs whitespace-nowrap text-ink-muted">{t.label}</span>
                  <span className={cn("text-3xl leading-[1.05] font-normal tracking-[-.03em] tabular-nums", t.hot ? "text-danger" : "text-ink")}>{t.count ?? "…"}</span>
                  <span className="truncate text-xs text-ink-muted">{t.sub || " "}</span>
                </button>
              );
            })}
          </section>
          {noteVisible && note ? <p className="text-sm text-ink-muted">{note}</p> : null}

          <TaskTable
            filter={{ ...filter, view }}
            showClosed={showClosed}
            sort={sort}
            onSort={(next) => patch({ sort: next === "due" ? "" : next })}
            onShowClosed={() => patch({ closed: "1" })}
            emptyText={empty[view]}
            openId={filter.open}
          />
        </div>
      </div>
      <TaskFormDrawer open={creating} task={null} onClose={() => setCreating(false)} />
    </main>
  );
}
