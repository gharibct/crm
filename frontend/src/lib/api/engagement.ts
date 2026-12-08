import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { toQuery, type UrlFilter } from "@/hooks/use-url-filter";
import { api, type Page } from "./client";
import { fetchAll } from "./paging";

// Mirrors backend/app/schemas/engagement.py: Sales Activities (primary context
// Account, Lead or Opportunity) and Tasks.

export type ContextType = "account" | "lead" | "opportunity";
export const CONTEXT_LABELS: Record<ContextType, string> = { account: "Account", lead: "Lead", opportunity: "Opportunity" };

export type Activity = {
  id: string;
  code: string;
  type_id: string;
  type_label: string;
  purpose_id: string | null;
  purpose_label: string;
  subject: string;
  context_type: ContextType;
  account_id: string;
  account_name: string;
  lead_id: string | null;
  opportunity_id: string | null;
  /** "<code> · <name>" of the lead / opportunity. */
  record_label: string;
  activity_at: string;
  owner_id: string;
  owner_name: string;
  contacts: { id: string; name: string; status: string }[];
  notes: string | null;
  follow_up_required: boolean;
  task_count: number;
  can_edit: boolean;
  /** Why it can't change at all: its opportunity is closed (decision 2026-12-03). */
  locked_reason: string | null;
  editable_until: string | null;
  created_at: string;
};

export type ActivityPayload = {
  type_id: string;
  purpose_id?: string | null;
  subject: string;
  context_type: ContextType;
  account_id?: string | null;
  lead_id?: string | null;
  opportunity_id?: string | null;
  activity_at: string;
  contact_ids: string[];
  notes?: string | null;
  follow_up_required: boolean;
  /** Log activity drawer: also update the lead's / opportunity's next step (same transaction). */
  next_step_update?: { next_step: string | null; next_follow_up_date: string | null } | null;
  /** Log activity drawer: also create one follow-up task (same transaction). */
  follow_up_task?: { title: string; assignee_id: string; due_date: string; description?: string | null } | null;
};

export const TASK_STATUSES = ["Not Started", "In Progress", "Completed", "Cancelled"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export type Task = {
  id: string;
  code: string;
  title: string;
  description: string | null;
  account_id: string | null;
  account_name: string;
  lead_id: string | null;
  opportunity_id: string | null;
  /** "<code> · <name>" of the lead / opportunity. */
  record_label: string;
  source_activity_id: string | null;
  source_activity_label: string;
  parent_task_id: string | null;
  parent_task_label: string;
  assignee_id: string;
  assignee_name: string;
  assigned_by: string;
  assigned_by_name: string;
  due_date: string;
  status: TaskStatus;
  completed_at: string | null;
  /** Outcome when Completed, reason when Cancelled. */
  closing_note: string | null;
  is_overdue: boolean;
  /** Whole days past the due date, when overdue. */
  days_overdue: number | null;
  can_edit: boolean;
  can_progress: boolean;
  /** Why it can't change at all: its opportunity is closed (decision 2026-12-03). */
  locked_reason: string | null;
  created_at: string;
  updated_at: string;
};

export type TaskPayload = {
  title: string;
  description?: string | null;
  account_id?: string | null;
  lead_id?: string | null;
  opportunity_id?: string | null;
  source_activity_id?: string | null;
  parent_task_id?: string | null;
  assignee_id: string;
  due_date: string;
  status?: TaskStatus;
  closing_note?: string | null;
};

// Mirrors schemas.enums.TaskView. The Tasks page tiles use mine / given / team_overdue / week / all.
export type TaskView = "mine" | "mine_open" | "assigned" | "given" | "open" | "overdue" | "team_overdue" | "week" | "done" | "all" | "";
export type TaskListState = "open" | "closed";
/** Tasks page table headers (backend schemas.enums.TaskSort): open tasks first, then this column. */
export type TaskSort = "due" | "title" | "assignee" | "status";

function useInvalidating<V, R>(fn: (v: V) => Promise<R>) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => queryClient.invalidateQueries() });
}

function useListQuery<T>(path: string, key: string, f: UrlFilter, skip: number, limit: number) {
  return useQuery({
    queryKey: [key, "list", toQuery(f, ["open", "tab"]).toString(), skip, limit],
    queryFn: () => {
      // Tasks use `view` (mine / assigned / ...) server-side, so it is not skipped here.
      const p = toQuery(f, ["open", "tab"]);
      p.set("skip", String(skip));
      p.set("limit", String(limit));
      return api.get<Page<T>>(`${path}?${p.toString()}`);
    },
    placeholderData: keepPreviousData,
  });
}

export const useActivities = (f: UrlFilter, skip: number, limit: number) => useListQuery<Activity>("/activities", "activities", f, skip, limit);
export const useTasks = (f: UrlFilter, skip: number, limit: number) => useListQuery<Task>("/tasks", "tasks", f, skip, limit);

/** Activities page: newest first, one page at a time ("Show older" appends the next). */
export function useActivityFeed(f: UrlFilter, pageSize: number) {
  const p = toQuery(f, ["open", "tab"]);
  return useInfiniteQuery({
    queryKey: ["activities", "feed", p.toString(), pageSize],
    queryFn: ({ pageParam }) => {
      const q = new URLSearchParams(p);
      q.set("skip", String(pageParam));
      q.set("limit", String(pageSize));
      return api.get<Page<Activity>>(`/activities?${q.toString()}`);
    },
    initialPageParam: 0,
    getNextPageParam: (last) => (last.skip + last.items.length < last.total ? last.skip + last.items.length : undefined),
  });
}

// Mirrors schemas.enums.ActivityWho / ActivityPeriod.
export type ActivityWho = "mine" | "team" | "all";
export const ACTIVITY_WHO_LABELS: Record<ActivityWho, string> = { mine: "Mine", team: "My team", all: "Everyone" };
export type ActivityPeriod = "last_60" | "this_week" | "this_month" | "this_quarter" | "custom" | "all";
export const ACTIVITY_PERIOD_LABELS: Record<ActivityPeriod, string> = {
  last_60: "Last 60 days",
  this_week: "This week",
  this_month: "This month",
  this_quarter: "This quarter",
  all: "Any time",
  custom: "Custom range…",
};

export type ActivitySummary = {
  this_week: number;
  this_week_accounts: number;
  last_30_days: number;
  last_30_days_accounts: number;
  quiet_accounts: number;
  quiet_account_names: string[];
  follow_ups_created: number;
};

export function useActivitySummary(who: ActivityWho) {
  return useQuery({ queryKey: ["activities", "summary", who], queryFn: () => api.get<ActivitySummary>(`/activities/summary?who=${who}`) });
}

export type ActivityTypeCount = { type_id: string; count: number };

/** Activities per type for the same filters as the list (type filter ignored). */
export function useActivityTypeCounts(f: UrlFilter) {
  const p = toQuery(f, ["view", "open", "tab", "type_id"]);
  return useQuery({
    queryKey: ["activities", "type-counts", p.toString()],
    queryFn: () => api.get<ActivityTypeCount[]>(`/activities/type-counts?${p.toString()}`),
  });
}

export function useActivity(id: string | null) {
  return useQuery({ queryKey: ["activities", "one", id], queryFn: () => api.get<Activity>(`/activities/${id}`), enabled: !!id });
}
export function useTask(id: string | null) {
  return useQuery({ queryKey: ["tasks", "one", id], queryFn: () => api.get<Task>(`/tasks/${id}`), enabled: !!id });
}

export const useCreateActivity = () => useInvalidating((p: ActivityPayload) => api.post<Activity>("/activities", p));
export const useUpdateActivity = () =>
  useInvalidating(({ id, ...p }: { id: string } & Partial<ActivityPayload>) => api.patch<Activity>(`/activities/${id}`, p));
export const useDeleteActivity = () => useInvalidating((id: string) => api.delete<void>(`/activities/${id}`));

export type TaskSummary = {
  my_open: number;
  my_overdue: number;
  /** Open tasks the caller gave someone else. */
  given_open: number;
  open: number;
  in_progress: number;
  overdue: number;
  oldest_overdue_days: number;
  /** Open, due today to Sunday. */
  due_this_week: number;
  completed_30d: number;
};

export type TaskGroupCounts = { overdue: number; today: number; later: number; closed: number };

/** Overdue / Today / Later / Completed and cancelled counts for the list's filters. */
export function useTaskGroups(f: UrlFilter) {
  const p = toQuery(f, ["open", "tab", "closed"]);
  return useQuery({ queryKey: ["tasks", "groups", p.toString()], queryFn: () => api.get<TaskGroupCounts>(`/tasks/groups?${p.toString()}`) });
}

/** Tasks page: open or closed tasks for the filters, one server page at a time ("Show more"). */
export function useTaskFeed(f: UrlFilter, state: TaskListState, pageSize: number, enabled = true) {
  const p = toQuery(f, ["open", "tab", "closed"]);
  p.set("state", state);
  return useInfiniteQuery({
    queryKey: ["tasks", "feed", p.toString(), pageSize],
    queryFn: ({ pageParam }) => {
      const q = new URLSearchParams(p);
      q.set("skip", String(pageParam));
      q.set("limit", String(pageSize));
      return api.get<Page<Task>>(`/tasks?${q.toString()}`);
    },
    initialPageParam: 0,
    getNextPageParam: (last) => (last.skip + last.items.length < last.total ? last.skip + last.items.length : undefined),
    enabled,
  });
}

export function useTaskSummary() {
  return useQuery({ queryKey: ["tasks", "summary"], queryFn: () => api.get<TaskSummary>("/tasks/summary"), staleTime: 60_000 });
}

export type UsualAssignee = { user_id: string; full_name: string; task_count: number };

/** Who most often gets a task with this title (server rule: last 180 days, at least twice). */
export function useUsualAssignee(title: string) {
  const t = title.trim();
  return useQuery({
    queryKey: ["tasks", "usual-assignee", t.toLowerCase()],
    queryFn: () => api.get<UsualAssignee | null>(`/tasks/usual-assignee?${new URLSearchParams({ title: t }).toString()}`),
    enabled: t.length > 0,
    staleTime: 5 * 60_000,
  });
}

export const useCreateTask = () => useInvalidating((p: TaskPayload) => api.post<Task>("/tasks", p));
export const useUpdateTask = () =>
  useInvalidating(({ id, ...p }: { id: string } & Partial<TaskPayload>) => api.patch<Task>(`/tasks/${id}`, p));
export const useDeleteTask = () => useInvalidating((id: string) => api.delete<void>(`/tasks/${id}`));

/** Link to an activity's / task's lead or opportunity (null for account-level rows). */
export function recordHref(r: { lead_id: string | null; opportunity_id: string | null }): string | null {
  return r.lead_id ? `/leads/${r.lead_id}` : r.opportunity_id ? `/opportunities/${r.opportunity_id}` : null;
}

export const fetchAllTasks = (f: UrlFilter) => fetchAll<Task>("/tasks", toQuery(f, ["open", "tab"]));
