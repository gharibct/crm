import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { toQuery, type UrlFilter } from "@/hooks/use-url-filter";
import { downloadFile } from "@/lib/download";
import { api, type Page } from "./client";
import type { AgeingBucket, LineItemType, ListFigures, OpportunityContact, StageTotals } from "./opportunities";

// Mirrors backend/app/schemas/lead.py (decision 2026-11-27: Leads and Opportunities are separate modules). A lead is
// qualified through the Lead sub-stages and ends by Convert (a new, linked Opportunity) or Disqualify. Its value is
// indicative only: it never counts in pipeline, forecast or bookings.

export type LeadStatus = "open" | "converted" | "disqualified";
export const LEAD_STATUS_LABELS: Record<LeadStatus, string> = { open: "Open", converted: "Converted", disqualified: "Disqualified" };
export type Disposition = "Unqualified" | "Not Interested";
export const DISPOSITIONS: Disposition[] = ["Unqualified", "Not Interested"];
export type LeadContact = OpportunityContact;

export type Lead = {
  id: string;
  code: string;
  legacy_code: string | null;
  name: string;
  account_id: string;
  account_name: string;
  account_status: string;
  sub_stage_id: string;
  /** Its stage flow (decision 2026-12-11); the server fills the default for older records. */
  flow_id: string | null;
  sub_stage_name: string;
  stage_color: string;
  stage_effective_date: string;
  days_in_stage: number;
  ageing_bucket: AgeingBucket | null;
  owner_id: string;
  owner_name: string;
  manager_name: string; // the owner's reporting manager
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
  indicative_value: number;
  exchange_rate: number;
  indicative_value_usd: number;
  next_step: string | null;
  next_follow_up_date: string | null;
  description: string | null;
  bant_budget: string | null;
  bant_authority: string | null;
  bant_need: string | null;
  bant_timeline: string | null;
  qualification_remarks: string | null;
  status: LeadStatus;
  disposition: Disposition | null;
  disposition_remarks: string | null;
  disposition_date: string | null;
  converted_opportunity_id: string | null;
  converted_opportunity_code: string;
  converted_at: string | null;
  classifications: Record<string, string>;
  is_open: boolean;
  needs_attention: boolean;
  can_edit: boolean;
  created_by_name: string;
  updated_by_name: string;
  created_at: string;
  updated_at: string;
};

export type LeadPayload = {
  name: string;
  account_id: string;
  sub_stage_id: string;
  flow_id?: string | null;
  owner_id?: string | null;
  geography_id?: string | null;
  region_id?: string | null;
  lead_type_id?: string | null;
  lead_source_id?: string | null;
  business_category_id?: string | null;
  currency: string;
  provisional_value?: number | null;
  indicative_value_usd?: number | null;
  next_step?: string | null;
  next_follow_up_date?: string | null;
  description?: string | null;
  bant_budget?: string | null;
  bant_authority?: string | null;
  bant_need?: string | null;
  bant_timeline?: string | null;
  qualification_remarks?: string | null;
  classifications: Record<string, string | null>;
  contacts?: { contact_id: string }[]; // create only (people named in an assistant draft)
};

/** The opportunity's first line, asked at Convert (a lead has no line items): SBU defaults to the lead's, the value
 *  to the lead's provisional value. */
export type ConvertFirstLine = {
  sbu_value_id?: string | null;
  item_type: LineItemType;
  offering_value_id?: string | null;
  product_value_id?: string | null;
  description?: string | null;
  line_value?: number | null;
  line_value_usd?: number | null;
};

export type ConvertPayload = {
  sub_stage_id: string;
  /** The opportunity's stage flow; default: the default opportunity flow. */
  flow_id?: string | null;
  name?: string | null;
  first_line: ConvertFirstLine;
  expected_close_date: string; // required: it dates the system revenue row (decision 2026-12-02)
  probability?: number | null;
  probability_justification?: string | null;
  remarks?: string | null;
};

export type LeadHistoryRow = {
  id: string;
  lead_id: string;
  from_sub_stage: string;
  to_sub_stage: string;
  effective_date: string;
  is_backward: boolean;
  remarks: string | null;
  changed_by_name: string;
  recorded_at: string;
  days_in_stage: number | null;
  is_current: boolean;
};

export type LeadCard = "open" | "converted" | "disqualified" | "all";
export type LeadListSummary = { cards: Record<LeadCard, ListFigures>; total: ListFigures; attention_count: number };

/** href of the lead list showing exactly the records behind a figure. */
export function leadsHref(f: UrlFilter): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `/leads?${s}` : "/leads";
}

const KEY = ["leads"] as const;
const UI_ONLY = ["view", "open", "tab", "sort", "group"];

export function useLeads(f: UrlFilter, opts: { skip: number; limit: number; sort?: string; enabled?: boolean }) {
  return useQuery({
    enabled: opts.enabled ?? true,
    queryKey: [...KEY, "list", toQuery(f).toString(), opts.skip, opts.limit, opts.sort ?? ""],
    queryFn: () => {
      const p = toQuery(f, UI_ONLY);
      p.set("skip", String(opts.skip));
      p.set("limit", String(opts.limit));
      if (opts.sort) p.set("sort", opts.sort);
      return api.get<Page<Lead>>(`/leads?${p.toString()}`);
    },
    placeholderData: keepPreviousData,
  });
}

export function useLeadSummary(f: UrlFilter, enabled = true) {
  const p = toQuery(f, UI_ONLY);
  return useQuery({
    enabled,
    queryKey: [...KEY, "summary", p.toString()],
    queryFn: () => api.get<LeadListSummary>(`/leads/summary?${p.toString()}`),
    placeholderData: keepPreviousData,
  });
}

/** Count and indicative USD value per Lead sub-stage of the filtered list (Kanban column headers). */
export function useLeadStageTotals(f: UrlFilter) {
  const p = toQuery(f, UI_ONLY);
  return useQuery({
    queryKey: [...KEY, "by-stage", p.toString()],
    queryFn: () => api.get<StageTotals[]>(`/leads/by-stage?${p.toString()}`),
    placeholderData: keepPreviousData,
  });
}

export const fetchLeads = (search: string, limit = 25, extra: UrlFilter = {}) => {
  const p = toQuery({ ...extra, search });
  p.set("limit", String(limit));
  return api.get<Page<Lead>>(`/leads?${p.toString()}`);
};
export const fetchLead = (id: string) => api.get<Lead>(`/leads/${id}`);

export function useLead(id: string, enabled = true) {
  return useQuery({ queryKey: [...KEY, "one", id], queryFn: () => fetchLead(id), enabled: enabled && !!id });
}
export function useLeadHistory(id: string) {
  return useQuery({ queryKey: [...KEY, "history", id], queryFn: () => api.get<LeadHistoryRow[]>(`/leads/${id}/history`) });
}
export function useLeadContacts(id: string) {
  return useQuery({ queryKey: [...KEY, "contacts", id], queryFn: () => api.get<LeadContact[]>(`/leads/${id}/contacts`) });
}

export const exportLeads = (f: UrlFilter) => downloadFile(`/leads/export?${toQuery(f, UI_ONLY).toString()}`, "leads.xlsx");

function useInvalidating<V, R>(fn: (v: V) => Promise<R>) {
  const queryClient = useQueryClient();
  // Leads feed accounts (lifecycle), home and, through Convert, opportunities: refresh everything.
  return useMutation({ mutationFn: fn, onSuccess: () => queryClient.invalidateQueries() });
}

export const useCreateLead = () => useInvalidating((p: LeadPayload) => api.post<Lead>("/leads", p));
export const useUpdateLead = () =>
  useInvalidating(({ id, ...p }: { id: string } & Partial<LeadPayload> & { owner_change_reason?: string; owner_effective_date?: string }) =>
    api.patch<Lead>(`/leads/${id}`, p));
export const useLeadTransition = () =>
  useInvalidating(({ id, ...p }: { id: string; sub_stage_id: string; flow_id?: string | null; effective_date: string; remarks?: string | null }) =>
    api.post<Lead>(`/leads/${id}/transition`, p)
  );
export const useDisqualifyLead = () =>
  useInvalidating(({ id, ...p }: { id: string; disposition: Disposition; remarks: string }) => api.post<Lead>(`/leads/${id}/disqualify`, p));
export const useConvertLead = () => useInvalidating(({ id, ...p }: { id: string } & ConvertPayload) => api.post<Lead>(`/leads/${id}/convert`, p));
export const useSaveLeadContacts = () =>
  useInvalidating(({ id, contacts }: { id: string; contacts: LeadContact[] }) =>
    api.put<LeadContact[]>(`/leads/${id}/contacts`, contacts.map((c) => ({ contact_id: c.contact_id, role_ids: c.role_ids })))
  );
export const useDeleteLead = () => useInvalidating((id: string) => api.delete<void>(`/leads/${id}`));
