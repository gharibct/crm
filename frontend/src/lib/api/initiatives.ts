import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { toQuery, type UrlFilter } from "@/hooks/use-url-filter";
import { downloadFile } from "@/lib/download";
import { api, type Page } from "./client";
import type { FunnelCode, MainStatus, StageType } from "./config";

// Mirrors backend/app/schemas/initiative.py: one Sales Initiative entity whose Main
// Status is Prospect, Lead or Opportunity.

export type Disposition = "Unqualified" | "Not Interested";
export const DISPOSITIONS: Disposition[] = ["Unqualified", "Not Interested"];
export type AgeingBucket = "0-30" | "31-60" | "61-90" | "90+";
export const AGEING_LABELS: Record<AgeingBucket, string> = {
  "0-30": "0–30 days", "31-60": "31–60 days", "61-90": "61–90 days", "90+": "Over 90 days",
};
export const STATES = [
  { value: "open", label: "Open" },
  { value: "active", label: "Open (not on hold)" },
  { value: "on_hold", label: "On hold" },
  { value: "won", label: "Closed Won" },
  { value: "lost", label: "Closed Lost" },
  { value: "closed", label: "Closed (Won or Lost)" },
  { value: "disposed", label: "Discontinued" },
] as const;

export type Contributor = { user_id: string; role_id: string; user_name?: string; role?: string };
export type InitiativeContact = {
  contact_id: string;
  role_ids: string[];
  contact_name?: string;
  designation?: string | null;
  email?: string | null;
  status?: string;
  roles?: string[];
};
export type LineItemInput = {
  category_id: string;
  description: string;
  quantity?: number | null;
  unit_price?: number | null;
  line_value?: number | null;
  revenue_stream_id?: string | null;
  arr?: number | null;
  remarks?: string | null;
};
export type LineItem = LineItemInput & {
  id: string;
  line_number: number;
  line_value: number;
  category: string;
  revenue_stream: string;
};

export type Initiative = {
  id: string;
  code: string;
  name: string;
  account_id: string;
  account_name: string;
  account_status: string;
  main_status: MainStatus;
  sub_stage_id: string;
  sub_stage_name: string;
  stage_type: StageType;
  stage_color: string;
  funnel_code: FunnelCode | null;
  stage_effective_date: string;
  days_in_stage: number;
  ageing_bucket: AgeingBucket | null;
  owner_id: string;
  owner_name: string;
  sales_team_id: string | null;
  sales_team_name: string;
  geography_id: string | null;
  geography_name: string;
  region_id: string | null;
  region_name: string;
  lead_type_id: string | null;
  lead_type: string;
  lead_source_id: string | null;
  lead_source: string;
  business_category_id: string | null;
  business_category: string;
  currency: string;
  provisional_value: number | null;
  estimated_value: number;
  probability: number;
  probability_overridden: boolean;
  probability_justification: string | null;
  weighted_value: number;
  estimated_value_usd: number;
  weighted_value_usd: number;
  expected_close_date: string | null;
  actual_close_date: string | null;
  next_step: string | null;
  next_follow_up_date: string | null;
  description: string | null;
  bant_budget: string | null;
  bant_authority: string | null;
  bant_need: string | null;
  bant_timeline: string | null;
  qualification_remarks: string | null;
  loss_reason_id: string | null;
  loss_reason: string;
  closure_remarks: string | null;
  on_hold: boolean;
  hold_reason_id: string | null;
  hold_reason: string;
  hold_remarks: string | null;
  hold_resume_date: string | null;
  disposition: Disposition | null;
  disposition_remarks: string | null;
  disposition_date: string | null;
  origin_initiative_id: string | null;
  origin_code: string;
  origin_type: "Split" | "Follow-on" | null;
  classifications: Record<string, string>;
  contributors: Contributor[];
  line_item_count: number;
  is_open: boolean;
  is_pipeline: boolean;
  // Server-computed (same rule as the list's "Need attention" filter).
  needs_attention: boolean;
  can_edit: boolean;
  created_by_name: string;
  updated_by_name: string;
  created_at: string;
  updated_at: string;
};

export type InitiativePayload = {
  name: string;
  account_id: string;
  main_status: MainStatus;
  sub_stage_id: string;
  owner_id?: string | null;
  sales_team_id?: string | null;
  geography_id?: string | null;
  region_id?: string | null;
  lead_type_id?: string | null;
  lead_source_id?: string | null;
  business_category_id?: string | null;
  currency: string;
  provisional_value?: number | null;
  probability?: number | null;
  probability_justification?: string | null;
  expected_close_date?: string | null;
  next_step?: string | null;
  next_follow_up_date?: string | null;
  description?: string | null;
  bant_budget?: string | null;
  bant_authority?: string | null;
  bant_need?: string | null;
  bant_timeline?: string | null;
  qualification_remarks?: string | null;
  closure_remarks?: string | null;
  classifications: Record<string, string | null>;
  contributors: Contributor[];
  follow_on_of_id?: string | null;
};

export type TransitionPayload = {
  main_status: MainStatus;
  sub_stage_id: string;
  effective_date: string;
  remarks?: string | null;
  probability?: number | null;
  probability_justification?: string | null;
  expected_close_date?: string | null;
  loss_reason_id?: string | null;
  closure_remarks?: string | null;
};

export type HistoryRow = {
  id: string;
  initiative_id: string;
  inherited: boolean;
  from_main_status: MainStatus | null;
  from_sub_stage: string;
  to_main_status: MainStatus;
  to_sub_stage: string;
  effective_date: string;
  probability: number;
  is_backward: boolean;
  remarks: string | null;
  changed_by_name: string;
  recorded_at: string;
  // Server-derived (services/initiatives.with_durations): null for the Closed Won / Lost row.
  days_in_stage: number | null;
  is_current: boolean;
  to_stage_type: StageType;
  to_funnel_code: FunnelCode | null;
};

export type StatusDuration = { main_status: MainStatus; days: number; stages: number };

/** Stage history totals (GET /initiatives/{id}/history/summary). */
export type Journey = {
  start_date: string;
  end_date: string | null;
  total_days: number;
  outcome: "open" | "won" | "lost" | "disposed";
  created_as: MainStatus | null;
  skipped_statuses: MainStatus[];
  by_status: StatusDuration[];
  longest_stage: string;
  longest_days: number | null;
};

/** href of the initiative list showing exactly the records behind a figure. */
export function initiativesHref(f: UrlFilter): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `/initiatives?${s}` : "/initiatives";
}

const KEY = ["initiatives"] as const;

export function useInitiatives(f: UrlFilter, opts: { skip: number; limit: number; sort?: string; enabled?: boolean }) {
  return useQuery({
    enabled: opts.enabled ?? true,
    queryKey: [...KEY, "list", toQuery(f).toString(), opts.skip, opts.limit, opts.sort ?? ""],
    queryFn: () => {
      const p = toQuery(f, ["view", "open", "tab", "sort"]);
      p.set("skip", String(opts.skip));
      p.set("limit", String(opts.limit));
      if (opts.sort) p.set("sort", opts.sort);
      return api.get<Page<Initiative>>(`/initiatives?${p.toString()}`);
    },
    placeholderData: keepPreviousData,
  });
}

export type ListFigures = { count: number; value_usd: number; weighted_usd: number };
export type LifecycleCard = "open" | "prospect" | "lead" | "opportunity" | "won" | "lost" | "all";
/** GET /initiatives/summary: lifecycle cards (other filters applied), the filtered list's
 *  totals, and how many of those need attention. */
export type InitiativeListSummary = { cards: Record<LifecycleCard, ListFigures>; total: ListFigures; attention_count: number };

export type StageTotals = { sub_stage_id: string; count: number; value_usd: number; weighted_usd: number };

/** Count and USD value per sub-stage of the filtered list (Kanban column headers). */
export function useStageTotals(f: UrlFilter) {
  const p = toQuery(f, ["view", "open", "tab", "sort", "group"]);
  return useQuery({
    queryKey: [...KEY, "by-stage", p.toString()],
    queryFn: () => api.get<StageTotals[]>(`/initiatives/by-stage?${p.toString()}`),
    placeholderData: keepPreviousData,
  });
}

export function useInitiativeSummary(f: UrlFilter) {
  const p = toQuery(f, ["view", "open", "tab", "sort"]);
  return useQuery({
    queryKey: [...KEY, "summary", p.toString()],
    queryFn: () => api.get<InitiativeListSummary>(`/initiatives/summary?${p.toString()}`),
    placeholderData: keepPreviousData,
  });
}

export const fetchInitiatives = (search: string, limit = 25, extra: UrlFilter = {}) => {
  const p = toQuery({ ...extra, search });
  p.set("limit", String(limit));
  return api.get<Page<Initiative>>(`/initiatives?${p.toString()}`);
};
export const fetchInitiative = (id: string) => api.get<Initiative>(`/initiatives/${id}`);

export function useInitiative(id: string, enabled = true) {
  return useQuery({ queryKey: [...KEY, "one", id], queryFn: () => fetchInitiative(id), enabled: enabled && !!id });
}
export function useInitiativeHistory(id: string) {
  return useQuery({ queryKey: [...KEY, "history", id], queryFn: () => api.get<HistoryRow[]>(`/initiatives/${id}/history`) });
}
export function useInitiativeJourney(id: string) {
  return useQuery({ queryKey: [...KEY, "history", id, "summary"], queryFn: () => api.get<Journey>(`/initiatives/${id}/history/summary`) });
}
export function useLineItems(id: string) {
  return useQuery({ queryKey: [...KEY, "lines", id], queryFn: () => api.get<LineItem[]>(`/initiatives/${id}/line-items`) });
}
export function useInitiativeContacts(id: string) {
  return useQuery({ queryKey: [...KEY, "contacts", id], queryFn: () => api.get<InitiativeContact[]>(`/initiatives/${id}/contacts`) });
}

export const exportInitiatives = (f: UrlFilter) =>
  downloadFile(`/initiatives/export?${toQuery(f, ["view", "open", "tab", "sort"]).toString()}`, "sales-initiatives.xlsx");

function useInvalidating<V, R>(fn: (v: V) => Promise<R>) {
  const queryClient = useQueryClient();
  // Initiatives feed accounts, orders, dashboards, reports and targets: refresh everything.
  return useMutation({ mutationFn: fn, onSuccess: () => queryClient.invalidateQueries() });
}

export const useCreateInitiative = () => useInvalidating((p: InitiativePayload) => api.post<Initiative>("/initiatives", p));
export const useUpdateInitiative = () =>
  useInvalidating(({ id, ...p }: { id: string } & Partial<InitiativePayload>) => api.patch<Initiative>(`/initiatives/${id}`, p));
export const useTransition = () =>
  useInvalidating(({ id, ...p }: { id: string } & TransitionPayload) => api.post<Initiative>(`/initiatives/${id}/transition`, p));
export const useHold = () =>
  useInvalidating(({ id, ...p }: { id: string; reason_id: string; remarks: string; resume_date?: string | null }) =>
    api.post<Initiative>(`/initiatives/${id}/hold`, p)
  );
export const useResume = () =>
  useInvalidating(({ id, remarks }: { id: string; remarks: string }) => api.post<Initiative>(`/initiatives/${id}/resume`, { remarks }));
export const useDispose = () =>
  useInvalidating(({ id, ...p }: { id: string; disposition: Disposition; remarks: string }) =>
    api.post<Initiative>(`/initiatives/${id}/disposition`, p)
  );
export const useSplit = () =>
  useInvalidating(({ id, ...p }: { id: string; name: string; move_line_item_ids: string[]; provisional_value?: number | null; remarks: string }) =>
    api.post<Initiative>(`/initiatives/${id}/split`, p)
  );
export const useSaveLineItems = () =>
  useInvalidating(({ id, items }: { id: string; items: LineItemInput[] }) => api.put<LineItem[]>(`/initiatives/${id}/line-items`, items));
export const useSaveInitiativeContacts = () =>
  useInvalidating(({ id, contacts }: { id: string; contacts: InitiativeContact[] }) =>
    api.put<InitiativeContact[]>(`/initiatives/${id}/contacts`, contacts.map((c) => ({ contact_id: c.contact_id, role_ids: c.role_ids })))
  );
export const useDeleteInitiative = () => useInvalidating((id: string) => api.delete<void>(`/initiatives/${id}`));
