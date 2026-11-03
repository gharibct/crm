import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api, type Page } from "./client";

// Mirrors backend/app/schemas/customers.py (accounts + contacts).

export type Account = {
  id: string;
  name: string;
  industry: string | null;
  geography: string | null;
  owner_id: string;
  owner_name: string;
  email: string | null;
  phone: string | null;
  city: string | null;
  remarks: string | null;
  contact_count: number;
  open_opportunity_count: number;
  open_pipeline: number;
  created_at: string;
  updated_at: string;
};

export type AccountPayload = {
  name: string;
  industry?: string | null;
  geography?: string | null;
  owner_id?: string | null;
  email?: string | null;
  phone?: string | null;
  city?: string | null;
  remarks?: string | null;
};

export type Contact = {
  id: string;
  account_id: string;
  account_name: string;
  name: string;
  designation: string | null;
  email: string | null;
  phone: string | null;
  remarks: string | null;
  created_at: string;
  updated_at: string;
};

export type ContactPayload = {
  account_id: string;
  name: string;
  designation?: string | null;
  email?: string | null;
  phone?: string | null;
  remarks?: string | null;
};

const ACCOUNTS = ["accounts"] as const;
const CONTACTS = ["contacts"] as const;

function qs(params: Record<string, string | number | undefined | null>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  return p.toString();
}

export function useAccounts(q: { search?: string; skip: number; limit: number }) {
  return useQuery({
    queryKey: [...ACCOUNTS, "list", q.search ?? "", q.skip, q.limit],
    queryFn: () => api.get<Page<Account>>(`/accounts?${qs({ search: q.search?.trim(), skip: q.skip, limit: q.limit })}`),
    placeholderData: keepPreviousData,
  });
}

export function useAccount(id: string) {
  return useQuery({ queryKey: [...ACCOUNTS, "one", id], queryFn: () => api.get<Account>(`/accounts/${id}`) });
}

// Imperative fetchers for the AccountCombo (FilteredCombo wants promises).
export const fetchAccounts = (search: string, limit: number) =>
  api.get<Page<Account>>(`/accounts?${qs({ search: search.trim(), limit })}`);
export const fetchAccount = (id: string) => api.get<Account>(`/accounts/${id}`);

function useInvalidating<V, R>(fn: (v: V) => Promise<R>) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => queryClient.invalidateQueries() });
}

export const useCreateAccount = () => useInvalidating((p: AccountPayload) => api.post<Account>("/accounts", p));
export const useUpdateAccount = () =>
  useInvalidating(({ id, ...p }: { id: string } & Partial<AccountPayload>) => api.patch<Account>(`/accounts/${id}`, p));
export const useDeleteAccount = () => useInvalidating((id: string) => api.delete<void>(`/accounts/${id}`));

export function useContacts(q: { search?: string; accountId?: string; skip: number; limit: number }) {
  return useQuery({
    queryKey: [...CONTACTS, "list", q.search ?? "", q.accountId ?? "", q.skip, q.limit],
    queryFn: () =>
      api.get<Page<Contact>>(
        `/contacts?${qs({ search: q.search?.trim(), account_id: q.accountId, skip: q.skip, limit: q.limit })}`
      ),
    placeholderData: keepPreviousData,
  });
}

export function useContact(id: string) {
  return useQuery({ queryKey: [...CONTACTS, "one", id], queryFn: () => api.get<Contact>(`/contacts/${id}`) });
}

export const useCreateContact = () => useInvalidating((p: ContactPayload) => api.post<Contact>("/contacts", p));
export const useUpdateContact = () =>
  useInvalidating(({ id, ...p }: { id: string } & Partial<ContactPayload>) => api.patch<Contact>(`/contacts/${id}`, p));
export const useDeleteContact = () => useInvalidating((id: string) => api.delete<void>(`/contacts/${id}`));
