import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { toQuery, type UrlFilter } from "@/hooks/use-url-filter";
import { downloadFile } from "@/lib/download";
import { api, type Page } from "./client";
import { fetchAll } from "./paging";
import type { FunnelCode, StageType } from "./config";

// Mirrors backend/app/schemas/opportunity.py and schemas/sales.py. Leads are a separate module (lib/api/leads.ts,
// decision 2026-11-27); an opportunity may come from converting one (lead_id).

export type AgeingBucket = "0-30" | "31-60" | "61-90" | "90+";
export const AGEING_LABELS: Record<AgeingBucket, string> = {
  "0-30": "0–30 days", "31-60": "31–60 days", "61-90": "61–90 days", "90+": "Over 90 days",
};
export const STATES = [
  // On hold counts nowhere (decision 2026-11-27), so "open" already excludes it; "active" is the same filter and
  // stays accepted only for older drill links.
  { value: "open", label: "Open" },
  { value: "on_hold", label: "On hold" },
  { value: "won", label: "Closed Won" },
  { value: "lost", label: "Closed Lost" },
  { value: "closed", label: "Closed (Won or Lost)" },
] as const;

export type Contributor = { user_id: string; role_id: string; user_name?: string; role?: string };
export type OpportunityContact = {
  contact_id: string;
  role_ids: string[];
  contact_name?: string;
  designation?: string | null;
  email?: string | null;
  status?: string;
  roles?: string[];
};
// What is sold (decision 2026-11-27): each line has its SBU and is Product (names a Product) or Services (names a
// Service Offering); the opportunity value is the sum of its lines. `id` keeps a line (and the revenue rows and sale items tied to it).
export const LINE_ITEM_TYPES = ["Services", "Product"] as const;
export type LineItemType = (typeof LINE_ITEM_TYPES)[number];
export type LineItemInput = {
  id?: string;
  sbu_value_id: string;
  item_type: LineItemType;
  offering_value_id?: string | null;
  product_value_id?: string | null;
  description: string;
  quantity?: number | null;
  unit_price?: number | null;
  line_value?: number | null;
  /** Left out: kept while the value is unchanged, else calculated at the record's rate. */
  line_value_usd?: number | null;
  revenue_stream_id?: string | null;
  arr?: number | null;
  remarks?: string | null;
  // Other line-level classifications (set to "Opportunity Line Item" in Sales Structure): {classification id: value id}.
  classifications?: Record<string, string | null>;
};
export type LineItem = LineItemInput & {
  id: string;
  line_number: number;
  line_value: number;
  line_value_usd: number;
  sbu: string;
  offering: string;
  product: string;
  revenue_stream: string;
  scheduled_total: number;
  revenue_term_count: number;
  /** What the hidden system rows hold for the line (2026-12-17): 0 = people scheduled all of it. */
  system_total: number;
  /** Dropped (2026-12-02): kept for history, never counted. */
  status: "Active" | "Dropped";
  drop_reason_id?: string | null;
  drop_reason: string;
  drop_remarks?: string | null;
};
/** Line item type labels (stored values stay "Services" / "Product"). */
export const LINE_ITEM_TYPE_LABEL: Record<LineItemType, string> = { Services: "Service", Product: "Product" };

// --- Revenue tab (revenue projection, 2026-11-29) ---------------------------------------------------------------
/** Set by the stage (decision 2026-12-16): Confirmed once Closed Won, else Projected. Recognized: migrated rows. */
export type RevenueStatus = "Projected" | "Confirmed" | "Recognized";
export type RevenueInput = {
  line_item_id: string;
  description: string;
  revenue_type_id: string;
  revenue_date: string; // yyyy-mm-dd
  amount: number;
  remarks: string | null;
};
export type RevenueRow = {
  id: string;
  sr_no: number;
  line_item_id: string | null;
  line_number: number | null;
  description: string | null;
  revenue_type_id: string | null;
  revenue_type: string;
  revenue_date: string;
  amount: number;
  amount_usd: number;
  status: RevenueStatus;
  remarks: string | null;
  milestone: string | null;
  payment_term: string;
  recognized_amount: number | null;
};
/** Revenue type reserved for the hidden system rows (backend services/opportunity_lines.SYSTEM_REVENUE_TYPE). */
export const SYSTEM_REVENUE_TYPE = "System Generated";
/** The rows people entered. `unscheduled` = estimated value − total; `auto_scheduled` is what the hidden system rows
 *  hold (decision 2026-12-16), which reports count. */
export type RevenueSummary = {
  items: RevenueRow[];
  total: number;
  estimated_value: number;
  unscheduled: number;
  auto_scheduled: number;
  total_usd: number;
  estimated_value_usd: number;
};

// --- Revenue planning (decision 2026-12-17; backend services/revenue_planning.py) --------------------------------
/** Split revenue (the screen sends one line): the chosen lines' projected rows are replaced by `rows` (Recognized rows stay). */
export type RevenuePlanInput = { line_item_ids: string[]; rows: RevenueInput[] };
/** One row as the user confirmed it in the Revenue impact step. */
export type RevenueAdjust = { id: string; revenue_date: string; amount: number };
export type RevenueImpactRow = {
  id: string;
  line_item_id: string;
  line_number: number;
  description: string | null;
  revenue_type: string;
  status: RevenueStatus;
  /** false: a Recognized row, shown for context only. */
  editable: boolean;
  old_date: string;
  new_date: string;
  old_amount: number;
  new_amount: number;
};
export type RevenueImpactLine = {
  line_item_id: string;
  line_number: number;
  description: string;
  old_value: number;
  new_value: number;
  /** The line's rows that aren't listed (they don't change). */
  other_total: number;
};
/** Empty `rows`: the change moves no revenue, nothing to confirm. */
export type RevenueImpact = { stamp: string; months: number; rows: RevenueImpactRow[]; lines: RevenueImpactLine[] };

// --- Sale Items tab (what is delivered as per the order, from L1; 2026-11-29) ------------------------------------
export type SaleItemInput = {
  line_item_id: string | null; // null = All
  item_type_id: string;
  quantity: number | null;
  unit_price: number | null;
  value: number;
  remarks: string | null;
};
export type SaleItem = SaleItemInput & { id: string; sr_no: number; line_number: number | null; item_type: string };
export type SaleItemsSummary = { items: SaleItem[]; total: number; estimated_value: number; open: boolean; reason: string | null };

export type Opportunity = {
  id: string;
  code: string;
  legacy_code: string | null;
  name: string;
  account_id: string;
  account_name: string;
  account_status: string;
  lead_id: string | null;
  lead_code: string;
  sub_stage_id: string;
  /** Its stage flow (decision 2026-12-11); the server fills the default for older records. */
  flow_id: string | null;
  sub_stage_name: string;
  stage_type: StageType;
  stage_color: string;
  funnel_code: FunnelCode | "Hold" | null;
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
  estimated_value: number;
  exchange_rate: number;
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
  /** PO / Contract captured on Closed Won (mandatory since 2026-12-03; older won records may have none). */
  po_number: string | null;
  po_attachment_id: string | null;
  po_attachment_name: string;
  on_hold: boolean;
  hold_reason_id: string | null;
  hold_reason: string;
  hold_remarks: string | null;
  hold_resume_date: string | null;
  origin_opportunity_id: string | null;
  origin_code: string;
  origin_type: "Split" | "Follow-on" | null;
  /** Only on the response of a Closed Won that moved lines still in hunt to a new opportunity. */
  carried_over?: { id: string; code: string; name: string } | null;
  classifications: Record<string, string>;
  contributors: Contributor[];
  line_item_count: number;
  // Roll-ups of the lines, largest line first.
  sbus: string[];
  sells: string[];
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

export type OpportunityPayload = {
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
  line_items?: LineItemInput[]; // create: at least one
  contacts?: { contact_id: string }[]; // create only (people named in an assistant draft)
  /** Edit only: the revenue rows as confirmed in the Revenue impact step, with that preview's stamp. */
  revenue_rows?: RevenueAdjust[];
  revenue_stamp?: string;
  /** Why the expected close date or a line's value changed: mandatory when either does (confirmation popup). */
  change_reason?: string;
};

export type TransitionPayload = {
  sub_stage_id: string;
  /** Switch to this stage flow while open; `sub_stage_id` must then be one of its stages. */
  flow_id?: string | null;
  effective_date: string;
  remarks?: string | null;
  probability?: number | null;
  probability_justification?: string | null;
  expected_close_date?: string | null;
  loss_reason_id?: string | null;
  closure_remarks?: string | null;
  /** Closed Won only, both mandatory: the PO / Contract Number and the id of the PO / Contract file (an attachment of
   * this opportunity). */
  po_number?: string | null;
  po_attachment_id?: string | null;
  /** Closed Won only: what happens to each line (unlisted lines are Won) and the new opportunity for "hunt" lines. */
  line_dispositions?: LineDispositionInput[];
  carry_over?: { name: string; sub_stage_id?: string | null; expected_close_date?: string | null } | null;
  /** A new expected close date moves the projected revenue: the rows as confirmed, with the preview's stamp. */
  revenue_rows?: RevenueAdjust[];
  revenue_stamp?: string;
  /** Why the expected close date changed (a move to an open stage). */
  change_reason?: string;
};

export type LineDisposition = "won" | "dropped" | "hunt";
export const LINE_DISPOSITION_LABEL: Record<LineDisposition, string> = {
  won: "Won",
  dropped: "Dropped",
  hunt: "Still in hunt",
};
export type LineDispositionInput = { line_id: string; disposition: LineDisposition; drop_reason_id?: string | null; remarks?: string | null };

export type HistoryRow = {
  id: string;
  opportunity_id: string;
  inherited: boolean;
  from_sub_stage: string;
  to_sub_stage: string;
  effective_date: string;
  probability: number;
  is_backward: boolean;
  remarks: string | null;
  changed_by_name: string;
  recorded_at: string;
  // Server-derived (services/opportunities.with_durations): null for the Closed Won / Lost row.
  days_in_stage: number | null;
  is_current: boolean;
  to_stage_type: StageType;
  to_funnel_code: FunnelCode | null;
};

export type FunnelDuration = { funnel_code: string; days: number; stages: number };

/** Stage history totals (GET /opportunities/{id}/history/summary). */
export type Journey = {
  start_date: string;
  end_date: string | null;
  total_days: number;
  outcome: "open" | "won" | "lost";
  by_funnel: FunnelDuration[];
  longest_stage: string;
  longest_days: number | null;
};

/** href of the opportunity list showing exactly the records behind a figure. */
export function opportunitiesHref(f: UrlFilter): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `/opportunities?${s}` : "/opportunities";
}

const KEY = ["opportunities"] as const;

export function useOpportunities(f: UrlFilter, opts: { skip: number; limit: number; sort?: string; enabled?: boolean }) {
  return useQuery({
    enabled: opts.enabled ?? true,
    queryKey: [...KEY, "list", toQuery(f).toString(), opts.skip, opts.limit, opts.sort ?? ""],
    queryFn: () => {
      const p = toQuery(f, ["view", "open", "tab", "sort"]);
      p.set("skip", String(opts.skip));
      p.set("limit", String(opts.limit));
      if (opts.sort) p.set("sort", opts.sort);
      return api.get<Page<Opportunity>>(`/opportunities?${p.toString()}`);
    },
    placeholderData: keepPreviousData,
  });
}

export type ListFigures = { count: number; value_usd: number; weighted_usd: number };
export type LifecycleCard = "open" | "on_hold" | "won" | "lost" | "all";
/** GET /opportunities/summary: lifecycle cards (other filters applied), the filtered list's
 *  totals, and how many of those need attention. */
export type OpportunityListSummary = { cards: Record<LifecycleCard, ListFigures>; total: ListFigures; attention_count: number };

export type StageTotals = { sub_stage_id: string; count: number; value_usd: number; weighted_usd: number };

/** Count and USD value per sub-stage of the filtered list (Kanban column headers). */
export function useStageTotals(f: UrlFilter) {
  const p = toQuery(f, ["view", "open", "tab", "sort", "group"]);
  return useQuery({
    queryKey: [...KEY, "by-stage", p.toString()],
    queryFn: () => api.get<StageTotals[]>(`/opportunities/by-stage?${p.toString()}`),
    placeholderData: keepPreviousData,
  });
}

export function useOpportunitySummary(f: UrlFilter, enabled = true) {
  const p = toQuery(f, ["view", "open", "tab", "sort"]);
  return useQuery({
    enabled,
    queryKey: [...KEY, "summary", p.toString()],
    queryFn: () => api.get<OpportunityListSummary>(`/opportunities/summary?${p.toString()}`),
    placeholderData: keepPreviousData,
  });
}

export const fetchOpportunities = (search: string, limit = 25, extra: UrlFilter = {}) => {
  const p = toQuery({ ...extra, search });
  p.set("limit", String(limit));
  return api.get<Page<Opportunity>>(`/opportunities?${p.toString()}`);
};
export const fetchOpportunity = (id: string) => api.get<Opportunity>(`/opportunities/${id}`);

export function useOpportunity(id: string, enabled = true) {
  return useQuery({ queryKey: [...KEY, "one", id], queryFn: () => fetchOpportunity(id), enabled: enabled && !!id });
}
export function useOpportunityHistory(id: string) {
  return useQuery({ queryKey: [...KEY, "history", id], queryFn: () => api.get<HistoryRow[]>(`/opportunities/${id}/history`) });
}
/** A change of the expected close date or of a line's value (`field`), with who, when and why. */
export type OpportunityChange = {
  id: string;
  field: "expected_close_date" | "line_value";
  line_number: number | null;
  old_value: string | null;
  new_value: string | null;
  reason: string | null;
  changed_by_name: string;
  changed_at: string;
};
export function useOpportunityChanges(id: string) {
  return useQuery({ queryKey: [...KEY, "changes", id], queryFn: () => api.get<OpportunityChange[]>(`/opportunities/${id}/changes`) });
}
export function useOpportunityJourney(id: string) {
  return useQuery({ queryKey: [...KEY, "history", id, "summary"], queryFn: () => api.get<Journey>(`/opportunities/${id}/history/summary`) });
}
export function useLineItems(id: string) {
  return useQuery({ queryKey: [...KEY, "lines", id], queryFn: () => api.get<LineItem[]>(`/opportunities/${id}/line-items`) });
}
export function useRevenue(oppId: string) {
  return useQuery({ queryKey: [...KEY, "revenue", oppId], queryFn: () => api.get<RevenueSummary>(`/opportunities/${oppId}/revenue`) });
}
export function useSaleItems(oppId: string) {
  return useQuery({ queryKey: [...KEY, "sale-items", oppId], queryFn: () => api.get<SaleItemsSummary>(`/opportunities/${oppId}/sale-items`) });
}
export function useOpportunityContacts(id: string) {
  return useQuery({ queryKey: [...KEY, "contacts", id], queryFn: () => api.get<OpportunityContact[]>(`/opportunities/${id}/contacts`) });
}

export const exportOpportunities = (f: UrlFilter) =>
  downloadFile(`/opportunities/export?${toQuery(f, ["view", "open", "tab", "sort"]).toString()}`, "sales-opportunities.xlsx");

function useInvalidating<V, R>(fn: (v: V) => Promise<R>) {
  const queryClient = useQueryClient();
  // Opportunities feed accounts, orders, dashboards, reports and targets: refresh everything.
  return useMutation({ mutationFn: fn, onSuccess: () => queryClient.invalidateQueries() });
}

export const useCreateOpportunity = () => useInvalidating((p: OpportunityPayload) => api.post<Opportunity>("/opportunities", p));
export const useUpdateOpportunity = () =>
  useInvalidating(({ id, ...p }: { id: string } & Partial<OpportunityPayload>) => api.patch<Opportunity>(`/opportunities/${id}`, p));
export const useTransition = () =>
  useInvalidating(({ id, ...p }: { id: string } & TransitionPayload) => api.post<Opportunity>(`/opportunities/${id}/transition`, p));
export const useHold = () =>
  useInvalidating(({ id, ...p }: { id: string; reason_id: string; remarks: string; resume_date?: string | null }) =>
    api.post<Opportunity>(`/opportunities/${id}/hold`, p)
  );
export const useResume = () =>
  useInvalidating(({ id, remarks }: { id: string; remarks: string }) => api.post<Opportunity>(`/opportunities/${id}/resume`, { remarks }));
export const useSplit = () =>
  useInvalidating(({ id, ...p }: { id: string; name: string; move_line_item_ids: string[]; remarks: string }) =>
    api.post<Opportunity>(`/opportunities/${id}/split`, p)
  );
export const useDropLine = () =>
  useInvalidating(({ id, lineId, reason_id, remarks }: { id: string; lineId: string; reason_id: string; remarks?: string | null }) =>
    api.post<LineItem[]>(`/opportunities/${id}/line-items/${lineId}/drop`, { reason_id, remarks })
  );
export const useRestoreLine = () =>
  useInvalidating(({ id, lineId }: { id: string; lineId: string }) => api.post<LineItem[]>(`/opportunities/${id}/line-items/${lineId}/restore`));
export const useSaveLineItems = () =>
  useInvalidating(({ id, items }: { id: string; items: LineItemInput[] }) => api.put<LineItem[]>(`/opportunities/${id}/line-items`, items));
/** Add (no rowId), edit or delete (`remove`) one revenue row. */
export const useSaveRevenue = () =>
  useInvalidating(({ id, rowId, body, remove }: { id: string; rowId?: string; body?: RevenueInput; remove?: boolean }) =>
    remove
      ? api.delete<RevenueSummary>(`/opportunities/${id}/revenue/${rowId}`)
      : rowId
        ? api.put<RevenueSummary>(`/opportunities/${id}/revenue/${rowId}`, body)
        : api.post<RevenueSummary>(`/opportunities/${id}/revenue`, body)
  );
export const usePlanRevenue = () =>
  useInvalidating(({ id, body }: { id: string; body: RevenuePlanInput }) => api.post<RevenueSummary>(`/opportunities/${id}/revenue/plan`, body));
/** What a new expected close date and / or new lines would do to the revenue rows. Nothing is saved, so nothing is
 *  invalidated. */
export const useRevenueImpact = () =>
  useMutation({
    mutationFn: ({ id, ...body }: { id: string; expected_close_date?: string | null; line_items?: LineItemInput[] }) =>
      api.post<RevenueImpact>(`/opportunities/${id}/revenue/impact`, body),
  });
/** The same check while the user is still editing (drawers): `body` is the request as JSON, empty = none. Not under
 *  the "opportunities" key, so saving elsewhere doesn't refetch it; gone once nothing shows it. */
export const useRevenueImpactPreview = (id: string, body: string) =>
  useQuery({
    queryKey: ["revenue-impact", id, body],
    queryFn: () => api.post<RevenueImpact>(`/opportunities/${id}/revenue/impact`, JSON.parse(body)),
    enabled: !!id && !!body,
    gcTime: 0,
    retry: false,
  });
/** Add (no rowId), edit or delete (`remove`) one sale item. */
export const useSaveSaleItem = () =>
  useInvalidating(({ id, rowId, body, remove }: { id: string; rowId?: string; body?: SaleItemInput; remove?: boolean }) =>
    remove
      ? api.delete<SaleItemsSummary>(`/opportunities/${id}/sale-items/${rowId}`)
      : rowId
        ? api.put<SaleItemsSummary>(`/opportunities/${id}/sale-items/${rowId}`, body)
        : api.post<SaleItemsSummary>(`/opportunities/${id}/sale-items`, body)
  );
export const useSaveOpportunityContacts = () =>
  useInvalidating(({ id, contacts }: { id: string; contacts: OpportunityContact[] }) =>
    api.put<OpportunityContact[]>(`/opportunities/${id}/contacts`, contacts.map((c) => ({ contact_id: c.contact_id, role_ids: c.role_ids })))
  );
export const useDeleteOpportunity = () => useInvalidating((id: string) => api.delete<void>(`/opportunities/${id}`));

export const fetchAllOpportunities = (f: UrlFilter, sort: string) => {
  const p = toQuery(f, ["view", "open", "tab", "sort"]);
  p.set("sort", sort);
  return fetchAll<Opportunity>("/opportunities", p);
};
