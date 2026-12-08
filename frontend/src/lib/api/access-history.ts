import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { api, type Page } from "./client";
import { fetchAll } from "./paging";

// User Access History (backend/app/api/v1/endpoints/access_history.py): who has used the application and when.

export type AccessActivity = "day" | "week" | "month" | "idle_month" | "never";

export const ACCESS_ACTIVITY_LABELS: Record<AccessActivity, string> = {
  day: "Active in the last 24 hours",
  week: "Active in the last 7 days",
  month: "Active in the last 30 days",
  idle_month: "Not active for 30+ days",
  never: "Never signed in",
};

export type AccessEvent = "sign_in" | "sign_out" | "work_as_start" | "work_as_stop";

export const ACCESS_EVENT_LABELS: Record<AccessEvent, string> = {
  sign_in: "Signed in",
  sign_out: "Signed out",
  work_as_start: "Started Work as",
  work_as_stop: "Ended Work as",
};

export const SIGN_IN_METHOD_LABELS: Record<string, string> = {
  password: "Password",
  entra: "Microsoft (Entra ID)",
  no_password: "Username only (dev)",
};

export type UserAccess = {
  id: string;
  full_name: string;
  email: string;
  ldap_username: string;
  role_name: string;
  is_active: boolean;
  last_login_at: string | null;
  /** Last request in a session (refreshed every few minutes); null before it was recorded. */
  last_seen_at: string | null;
  sign_ins_30d: number;
};

export type AccessSummary = {
  active_users: number;
  active_day: number;
  active_week: number;
  active_month: number;
  never_signed_in: number;
};

export type AccessEventRow = {
  id: string;
  at: string;
  user_id: string | null;
  user_name: string;
  event: AccessEvent;
  /** Sign-in method, or the person worked as. */
  detail: string | null;
};

export function useAccessSummary() {
  return useQuery({
    queryKey: ["access-history", "summary"],
    queryFn: () => api.get<AccessSummary>("/access-history/summary"),
  });
}

export type UserAccessQuery = {
  search: string;
  roleCode: string;
  active: "true" | "false" | "";
  activity: AccessActivity | "";
  skip: number;
  limit: number;
};

function userAccessParams(q: Omit<UserAccessQuery, "skip" | "limit">): URLSearchParams {
  const params = new URLSearchParams();
  if (q.search.trim()) params.set("search", q.search.trim());
  if (q.roleCode) params.set("role_code", q.roleCode);
  if (q.active) params.set("is_active", q.active);
  if (q.activity) params.set("activity", q.activity);
  return params;
}

export const fetchAllUserAccess = (q: Omit<UserAccessQuery, "skip" | "limit">) =>
  fetchAll<UserAccess>("/access-history/users", userAccessParams(q));

export function useUserAccess(q: UserAccessQuery) {
  const search = q.search.trim();
  return useQuery({
    queryKey: ["access-history", "users", search, q.roleCode, q.active, q.activity, q.skip, q.limit] as const,
    queryFn: () => {
      const params = userAccessParams(q);
      params.set("skip", String(q.skip));
      params.set("limit", String(q.limit));
      return api.get<Page<UserAccess>>(`/access-history/users?${params.toString()}`);
    },
    placeholderData: keepPreviousData,
  });
}

export type AccessEventQuery = {
  userId: string | null;
  event: AccessEvent | "";
  /** Local calendar dates (YYYY-MM-DD), inclusive; sent as local-midnight instants. */
  from: string;
  to: string;
  skip: number;
  limit: number;
};

function localMidnight(isoDate: string, addDays = 0): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(y, m - 1, d + addDays).toISOString();
}

function eventParams(q: Omit<AccessEventQuery, "skip" | "limit">): URLSearchParams {
  const params = new URLSearchParams();
  if (q.userId) params.set("user_id", q.userId);
  if (q.event) params.set("event", q.event);
  if (q.from) params.set("since", localMidnight(q.from));
  if (q.to) params.set("until", localMidnight(q.to, 1));
  return params;
}

export const fetchAllAccessEvents = (q: Omit<AccessEventQuery, "skip" | "limit">) =>
  fetchAll<AccessEventRow>("/access-history/events", eventParams(q));

export function useAccessEvents(q: AccessEventQuery) {
  return useQuery({
    queryKey: ["access-history", "events", q.userId ?? "", q.event, q.from, q.to, q.skip, q.limit] as const,
    queryFn: () => {
      const params = eventParams(q);
      params.set("skip", String(q.skip));
      params.set("limit", String(q.limit));
      return api.get<Page<AccessEventRow>>(`/access-history/events?${params.toString()}`);
    },
    placeholderData: keepPreviousData,
  });
}
