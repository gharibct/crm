import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api, type Page } from "./client";

// Mirrors backend/app/schemas/engagement.py (activities + tasks).

export type ContextType = "opportunity" | "account" | "lead" | "interest";
export const CONTEXT_LABELS: Record<ContextType, string> = {
  opportunity: "Opportunity",
  account: "Account",
  lead: "Lead",
  interest: "Sales Interest",
};
export const CONTEXT_ROUTES: Record<ContextType, string> = {
  opportunity: "/opportunities",
  account: "/accounts",
  lead: "/leads",
  interest: "/interests",
};

export type Activity = {
  id: string;
  type_id: string;
  purpose_id: string | null;
  subject: string;
  activity_at: string;
  context_type: ContextType;
  context_id: string;
  context_label: string;
  notes: string | null;
  remarks: string | null;
  created_by: string;
  created_by_name: string;
  created_at: string;
  updated_at: string;
  can_edit: boolean;
};

export type ActivityPayload = {
  type_id: string;
  purpose_id?: string | null;
  subject: string;
  activity_at: string;
  context_type: ContextType;
  context_id: string;
  notes?: string | null;
  remarks?: string | null;
};

export type ActivityQuery = {
  contextType?: ContextType;
  contextId?: string;
  accountId?: string;
  typeId?: string;
  createdBy?: string;
  when?: "upcoming" | "past" | "";
  search?: string;
  skip: number;
  limit: number;
};

export const TASK_STATUSES = ["Not Started", "In Progress", "Completed", "Cancelled"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export const TASK_PRIORITIES = ["High", "Medium", "Low"] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];
export const DEPARTMENTS = ["Sales", "Presales", "Delivery", "Finance", "Legal", "Other"] as const;
export type Department = (typeof DEPARTMENTS)[number];

export type Task = {
  id: string;
  title: string;
  description: string | null;
  assignee_id: string;
  assignee_name: string;
  department: Department;
  due_date: string;
  priority: TaskPriority;
  status: TaskStatus;
  is_overdue: boolean;
  context_type: ContextType | null;
  context_id: string | null;
  context_label: string;
  created_by: string;
  created_by_name: string;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
  can_delete: boolean;
};

export type TaskPayload = {
  title: string;
  description?: string | null;
  assignee_id?: string | null;
  department: Department;
  due_date: string;
  priority: TaskPriority;
  status: TaskStatus;
  context_type?: ContextType | null;
  context_id?: string | null;
};

export type TaskView = "mine" | "assigned" | "overdue" | "week" | "open" | "done" | "";

function qs(params: Record<string, string | number | undefined | null>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  return p.toString();
}

function useInvalidating<V, R>(fn: (v: V) => Promise<R>) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => queryClient.invalidateQueries() });
}

export function useActivities(q: ActivityQuery) {
  return useQuery({
    queryKey: ["activities", "list", q],
    queryFn: () =>
      api.get<Page<Activity>>(
        `/activities?${qs({
          context_type: q.contextType,
          context_id: q.contextId,
          account_id: q.accountId,
          type_id: q.typeId,
          created_by: q.createdBy,
          when: q.when,
          search: q.search?.trim(),
          skip: q.skip,
          limit: q.limit,
        })}`
      ),
    placeholderData: keepPreviousData,
  });
}

export const useCreateActivity = () => useInvalidating((p: ActivityPayload) => api.post<Activity>("/activities", p));
export const useUpdateActivity = () =>
  useInvalidating(({ id, ...p }: { id: string } & Partial<ActivityPayload>) => api.patch<Activity>(`/activities/${id}`, p));
export const useDeleteActivity = () => useInvalidating((id: string) => api.delete<void>(`/activities/${id}`));

export function useTasks(q: { view?: TaskView; contextType?: ContextType; contextId?: string; search?: string; skip: number; limit: number }) {
  return useQuery({
    queryKey: ["tasks", "list", q],
    queryFn: () =>
      api.get<Page<Task>>(
        `/tasks?${qs({
          view: q.view,
          context_type: q.contextType,
          context_id: q.contextId,
          search: q.search?.trim(),
          skip: q.skip,
          limit: q.limit,
        })}`
      ),
    placeholderData: keepPreviousData,
  });
}

export type TaskSummary = {
  my_open: number;
  my_overdue: number;
  open: number;
  in_progress: number;
  overdue: number;
  completed_30d: number;
};

export function useTaskSummary() {
  return useQuery({
    queryKey: ["tasks", "summary"],
    queryFn: () => api.get<TaskSummary>("/tasks/summary"),
    staleTime: 60_000,
  });
}

export const useCreateTask = () => useInvalidating((p: TaskPayload) => api.post<Task>("/tasks", p));
export const useUpdateTask = () =>
  useInvalidating(({ id, ...p }: { id: string } & Partial<TaskPayload>) => api.patch<Task>(`/tasks/${id}`, p));
export const useDeleteTask = () => useInvalidating((id: string) => api.delete<void>(`/tasks/${id}`));
