import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api, type Page } from "./client";

// Mirrors backend/app/schemas/customers.py (leads + sales interests).

export const LEAD_STATUSES = ["New", "Contacted", "Qualified", "Unqualified", "Converted"] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];
export const INTEREST_STATUSES = ["Exploring", "Active", "Converted", "On Hold", "Dropped"] as const;
export type InterestStatus = (typeof INTEREST_STATUSES)[number];

export type Lead = {
  id: string;
  name: string;
  company: string;
  designation: string | null;
  email: string | null;
  phone: string | null;
  source_id: string | null;
  owner_id: string;
  owner_name: string;
  status: LeadStatus;
  notes: string | null;
  remarks: string | null;
  created_by: string;
  converted_at: string | null;
  converted_account_id: string | null;
  converted_contact_id: string | null;
  converted_opportunity_id: string | null;
  created_at: string;
  updated_at: string;
};

export type LeadPayload = {
  name: string;
  company: string;
  designation?: string | null;
  email?: string | null;
  phone?: string | null;
  source_id?: string | null;
  owner_id?: string | null;
  status?: LeadStatus;
  notes?: string | null;
  remarks?: string | null;
};

export type Interest = {
  id: string;
  title: string;
  account_id: string;
  account_name: string;
  owner_id: string;
  owner_name: string;
  description: string | null;
  status: InterestStatus;
  remarks: string | null;
  opportunity_ids: string[];
  created_by: string;
  created_at: string;
  updated_at: string;
};

export type InterestPayload = {
  title: string;
  account_id: string;
  owner_id?: string | null;
  description?: string | null;
  status?: InterestStatus;
  remarks?: string | null;
};

export type InterestHistory = { id: string; text: string; created_by: string | null; created_by_name: string; created_at: string };

function qs(params: Record<string, string | number | undefined | null>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  return p.toString();
}

function useInvalidating<V, R>(fn: (v: V) => Promise<R>) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => queryClient.invalidateQueries() });
}

export function useLeads(q: { search?: string; status?: string; sourceId?: string; skip: number; limit: number }) {
  return useQuery({
    queryKey: ["leads", "list", q.search ?? "", q.status ?? "", q.sourceId ?? "", q.skip, q.limit],
    queryFn: () =>
      api.get<Page<Lead>>(
        `/leads?${qs({ search: q.search?.trim(), status: q.status, source_id: q.sourceId, skip: q.skip, limit: q.limit })}`
      ),
    placeholderData: keepPreviousData,
  });
}

export const useLeadSummary = () =>
  useQuery({ queryKey: ["leads", "summary"], queryFn: () => api.get<Record<string, number>>("/leads/summary") });
export const useLead = (id: string) => useQuery({ queryKey: ["leads", "one", id], queryFn: () => api.get<Lead>(`/leads/${id}`) });
export const useCreateLead = () => useInvalidating((p: LeadPayload) => api.post<Lead>("/leads", p));
export const useUpdateLead = () =>
  useInvalidating(({ id, ...p }: { id: string } & Partial<LeadPayload>) => api.patch<Lead>(`/leads/${id}`, p));
export const useDeleteLead = () => useInvalidating((id: string) => api.delete<void>(`/leads/${id}`));
export const useConvertLead = () =>
  useInvalidating(
    ({ id, ...p }: { id: string; account_id?: string | null; industry?: string; geography?: string; create_contact: boolean }) =>
      api.post<{ lead: Lead; account_id: string; contact_id: string | null }>(`/leads/${id}/convert`, p)
  );

export function useInterests(q: { search?: string; status?: string; accountId?: string; skip: number; limit: number }) {
  return useQuery({
    queryKey: ["interests", "list", q.search ?? "", q.status ?? "", q.accountId ?? "", q.skip, q.limit],
    queryFn: () =>
      api.get<Page<Interest>>(
        `/interests?${qs({ search: q.search?.trim(), status: q.status, account_id: q.accountId, skip: q.skip, limit: q.limit })}`
      ),
    placeholderData: keepPreviousData,
  });
}

export const useInterestSummary = () =>
  useQuery({ queryKey: ["interests", "summary"], queryFn: () => api.get<Record<string, number>>("/interests/summary") });
export const useInterest = (id: string) =>
  useQuery({ queryKey: ["interests", "one", id], queryFn: () => api.get<Interest>(`/interests/${id}`) });
export const useInterestHistory = (id: string) =>
  useQuery({ queryKey: ["interests", "history", id], queryFn: () => api.get<InterestHistory[]>(`/interests/${id}/history`) });
export const useCreateInterest = () => useInvalidating((p: InterestPayload) => api.post<Interest>("/interests", p));
export const useUpdateInterest = () =>
  useInvalidating(({ id, ...p }: { id: string } & Partial<InterestPayload>) => api.patch<Interest>(`/interests/${id}`, p));
export const useDeleteInterest = () => useInvalidating((id: string) => api.delete<void>(`/interests/${id}`));
export const useLinkInterest = () =>
  useInvalidating(({ id, opportunityId }: { id: string; opportunityId: string }) =>
    api.post<Interest>(`/interests/${id}/links`, { opportunity_id: opportunityId })
  );
export const useUnlinkInterest = () =>
  useInvalidating(({ id, opportunityId }: { id: string; opportunityId: string }) =>
    api.delete<Interest>(`/interests/${id}/links/${opportunityId}`)
  );
