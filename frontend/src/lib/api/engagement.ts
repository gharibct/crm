import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { toQuery, type UrlFilter } from "@/hooks/use-url-filter";
import { api, type Page } from "./client";

// Mirrors backend/app/schemas/engagement.py: Sales Activities (primary context
// Account or Sales Initiative) and Tasks.

export type ContextType = "account" | "initiative";
export const CONTEXT_LABELS: Record<ContextType, string> = { account: "Account", initiative: "Sales Initiative" };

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
  initiative_id: string | null;
  initiative_label: string;
  activity_at: string;
  owner_id: string;
  owner_name: string;
  contacts: { id: string; name: string; status: string }[];
  notes: string | null;
  follow_up_required: boolean;
  task_count: number;
  can_edit: boolean;
  editable_until: string | null;
  created_at: string;
};

export type ActivityPayload = {
  type_id: string;
  purpose_id?: string | null;
  subject: string;
  context_type: ContextType;
  account_id?: string | null;
  initiative_id?: string | null;
  activity_at: string;
  contact_ids: string[];
  notes?: string | null;
  follow_up_required: boolean;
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
  initiative_id: string | null;
  initiative_label: string;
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
  remarks: string | null;
  is_overdue: boolean;
  can_edit: boolean;
  can_progress: boolean;
  created_at: string;
  updated_at: string;
};

export type TaskPayload = {
  title: string;
  description?: string | null;
  account_id?: string | null;
  initiative_id?: string | null;
  source_activity_id?: string | null;
  parent_task_id?: string | null;
  assignee_id: string;
  due_date: string;
  remarks?: string | null;
  status?: TaskStatus;
};

export type TaskView = "mine" | "assigned" | "open" | "overdue" | "done" | "";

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

export type TaskSummary = { my_open: number; my_overdue: number; open: number; in_progress: number; overdue: number; completed_30d: number };

export function useTaskSummary() {
  return useQuery({ queryKey: ["tasks", "summary"], queryFn: () => api.get<TaskSummary>("/tasks/summary"), staleTime: 60_000 });
}

export const useCreateTask = () => useInvalidating((p: TaskPayload) => api.post<Task>("/tasks", p));
export const useUpdateTask = () =>
  useInvalidating(({ id, ...p }: { id: string } & Partial<TaskPayload>) => api.patch<Task>(`/tasks/${id}`, p));
export const useDeleteTask = () => useInvalidating((id: string) => api.delete<void>(`/tasks/${id}`));
