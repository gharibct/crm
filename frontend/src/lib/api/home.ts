import { useQuery } from "@tanstack/react-query";

import { api } from "./client";
import type { DealRow } from "./analytics";

// Mirrors backend/app/schemas/home.py. One summary call per visit; every figure is USD and every
// section is already limited to the caller's scope and role.

export type HomeView = "salesperson" | "manager" | "head";

export type HomeQuarter = {
  label: string;
  scope_label: string;
  won: number;
  commit: number;
  best_case: number;
  pipeline: number;
  forecast: number;
  target: number | null;
  gap: number | null;
  open_value: number;
  remaining: number | null;
  coverage: number | null;
  won_deals: number;
  commit_deals: number;
  best_case_deals: number;
  pace_pct: number;
  drill: Record<string, string>;
};

export type HomeTaskRow = {
  kind: "task" | "activity" | "lead_follow_up" | "follow_up";
  id: string;
  title: string;
  context: string;
  due_date: string;
  days_overdue: number;
  assignee_name: string | null;
  next_step: string | null;
  can_progress: boolean;
};

export type HomeTasks = {
  overdue: number;
  due_today: number;
  open_total: number;
  oldest_overdue_days: number;
  rows: HomeTaskRow[];
};

export type HomeDeals = {
  attention_count: number;
  open_count: number;
  rows: DealRow[];
  drill: Record<string, string>;
};

export type HomeDraftOrder = {
  id: string;
  code: string;
  account_name: string;
  opportunity_id: string | null;
  opportunity_name: string;
  value: number;
  days_waiting: number;
};

export type HomeFreshAccount = { id: string; name: string; created_by_name: string; days_waiting: number };

export type HomeWaiting = {
  draft_orders: { count: number; total_value: number; oldest_days: number; rows: HomeDraftOrder[] } | null;
  fresh_accounts: { count: number; oldest_days: number; rows: HomeFreshAccount[] } | null;
  can_approve: boolean;
};

export type HomeQuietAccount = {
  id: string;
  name: string;
  status_label: string;
  owner_name: string;
  manager_name: string; // the owner's reporting manager
  last_interaction_date: string | null;
  days_quiet: number;
  never_contacted: boolean;
  open_value: number;
};

export type HomeActivity = {
  colleagues: { id: string; subject: string; account_name: string; owner_name: string; activity_at: string }[] | null;
  members: { user_id: string; name: string; activities: number; accounts: number; last_activity: string | null }[] | null;
};

export type HomePersonRow = {
  key: string;
  label: string;
  target: number | null;
  won: number;
  commit: number;
  attainment: number | null;
  coverage: number | null;
  open_count: number;
  attention_count: number;
  drill: Record<string, string>;
};

export type HomeSummary = {
  view: HomeView;
  today: string;
  quarter_label: string;
  week: number;
  weeks: number;
  reporting_currency: string;
  quarter: HomeQuarter;
  tasks: HomeTasks | null;
  deals: HomeDeals;
  waiting: HomeWaiting;
  quiet: { count: number; stale_days: number; strategic_only: boolean; rows: HomeQuietAccount[] };
  activity: HomeActivity | null;
  people: { group_label: string; rows: HomePersonRow[]; total: HomePersonRow } | null;
  can_create: boolean;
};


/** The caller's Home. The layout follows their place in the reporting hierarchy; `asView` (role administrators)
 *  previews another layout over the caller's own data. */
export function useHome(asView?: HomeView | null) {
  return useQuery({
    queryKey: ["home", asView ?? "me"],
    queryFn: () => api.get<HomeSummary>(asView ? `/home?as_view=${asView}` : "/home"),
  });
}
