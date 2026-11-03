import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api, type Page } from "./client";
import type { StageType } from "./config";

// Mirrors backend/app/schemas/opportunity.py. OppFilter is the one filter shape
// shared by the list, the board, the dashboard, the pipeline screen, every
// drill-down link and the CSV export; it round-trips through the URL.

export type Contributor = { user_id: string; role: string; user_name?: string };

export type Opportunity = {
  id: string;
  code: string;
  name: string;
  account_id: string;
  account_name: string;
  owner_id: string;
  owner_name: string;
  org_unit_id: string;
  org_unit_name: string;
  value: number;
  currency: string;
  value_base: number;
  weighted_base: number;
  expected_close_date: string | null;
  stage_id: string;
  stage_name: string;
  stage_type: StageType;
  stage_color: string;
  probability: number;
  probability_overridden: boolean;
  probability_justification: string | null;
  dimensions: Record<string, string>;
  contributors: Contributor[];
  description: string | null;
  remarks: string | null;
  loss_reason_id: string | null;
  loss_notes: string | null;
  closed_date: string | null;
  lead_id: string | null;
  sales_interest_id: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  can_edit: boolean;
};

export type OpportunityPayload = {
  name: string;
  account_id: string;
  owner_id?: string | null;
  org_unit_id: string;
  value: number;
  currency: string;
  expected_close_date?: string | null;
  stage_id?: string;
  probability?: number | null;
  probability_justification?: string | null;
  dimensions: Record<string, string | null>;
  contributors: Contributor[];
  description?: string | null;
  remarks?: string | null;
  lead_id?: string | null;
  sales_interest_id?: string | null;
};

export type StageChangePayload = {
  stage_id: string;
  effective_date: string;
  loss_reason_id?: string | null;
  loss_notes?: string | null;
  note?: string | null;
  expected_close_date?: string | null;
};

export type StageHistory = {
  id: string;
  from_stage_id: string | null;
  to_stage_id: string;
  effective_date: string;
  probability: number;
  note: string | null;
  changed_by: string | null;
  changed_by_name: string;
  recorded_at: string;
};

export type OppStatus = "open" | "won" | "lost" | "closed";

export type OppFilter = {
  search?: string;
  owner_id?: string;
  org_unit_id?: string;
  stage_id?: string;
  status?: OppStatus;
  period?: string;
  quarter?: string;
  account_id?: string;
  sales_interest_id?: string;
  dims: Record<string, string>;
};

const SIMPLE_KEYS = [
  "search",
  "owner_id",
  "org_unit_id",
  "stage_id",
  "status",
  "period",
  "quarter",
  "account_id",
  "sales_interest_id",
] as const;

/** Filter -> URLSearchParams in the backend's query format (dims as repeated `dim=<dim>:<value>`). */
export function filterToParams(f: OppFilter): URLSearchParams {
  const p = new URLSearchParams();
  for (const k of SIMPLE_KEYS) {
    const v = f[k];
    if (v) p.set(k, v);
  }
  for (const [d, v] of Object.entries(f.dims)) if (v) p.append("dim", `${d}:${v}`);
  return p;
}

export function paramsToFilter(p: URLSearchParams): OppFilter {
  const f: OppFilter = { dims: {} };
  for (const k of SIMPLE_KEYS) {
    const v = p.get(k);
    if (v) (f as Record<string, unknown>)[k] = v;
  }
  for (const item of p.getAll("dim")) {
    const [d, v] = item.split(":");
    if (d && v) f.dims[d] = v;
  }
  return f;
}

export function filterKey(f: OppFilter): string {
  return filterToParams(f).toString();
}

/** href of the opportunity list showing exactly the deals behind a figure. */
export function opportunitiesHref(f: OppFilter): string {
  const s = filterToParams(f).toString();
  return s ? `/opportunities?${s}` : "/opportunities";
}

const KEY = ["opportunities"] as const;

export function useOpportunities(f: OppFilter, opts: { skip: number; limit: number; sort?: string }) {
  return useQuery({
    queryKey: [...KEY, "list", filterKey(f), opts.skip, opts.limit, opts.sort ?? ""],
    queryFn: () => {
      const p = filterToParams(f);
      p.set("skip", String(opts.skip));
      p.set("limit", String(opts.limit));
      if (opts.sort) p.set("sort", opts.sort);
      return api.get<Page<Opportunity>>(`/opportunities?${p.toString()}`);
    },
    placeholderData: keepPreviousData,
  });
}

export function useOpportunity(id: string) {
  return useQuery({ queryKey: [...KEY, "one", id], queryFn: () => api.get<Opportunity>(`/opportunities/${id}`) });
}

export function useStageHistory(id: string) {
  return useQuery({ queryKey: [...KEY, "history", id], queryFn: () => api.get<StageHistory[]>(`/opportunities/${id}/history`) });
}

// Imperative fetch for pickers (link an opportunity to a sales interest).
export const fetchOpportunities = (f: OppFilter, limit = 50) => {
  const p = filterToParams(f);
  p.set("limit", String(limit));
  return api.get<Page<Opportunity>>(`/opportunities?${p.toString()}`);
};

export async function downloadOpportunitiesCsv(f: OppFilter): Promise<void> {
  const blob = await api.getBlob(`/opportunities/export?${filterToParams(f).toString()}`);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "opportunities.csv";
  a.click();
  URL.revokeObjectURL(url);
}

function useInvalidating<V, R>(fn: (v: V) => Promise<R>) {
  const queryClient = useQueryClient();
  // Deals feed analytics, targets, accounts and interests: refresh everything.
  return useMutation({ mutationFn: fn, onSuccess: () => queryClient.invalidateQueries() });
}

export const useCreateOpportunity = () =>
  useInvalidating((p: OpportunityPayload) => api.post<Opportunity>("/opportunities", p));
export const useUpdateOpportunity = () =>
  useInvalidating(({ id, ...p }: { id: string } & Partial<OpportunityPayload>) =>
    api.patch<Opportunity>(`/opportunities/${id}`, p)
  );
export const useChangeStage = () =>
  useInvalidating(({ id, ...p }: { id: string } & StageChangePayload) =>
    api.post<Opportunity>(`/opportunities/${id}/stage`, p)
  );
export const useDeleteOpportunity = () => useInvalidating((id: string) => api.delete<void>(`/opportunities/${id}`));
