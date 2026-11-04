import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { toQuery, type UrlFilter } from "@/hooks/use-url-filter";
import { api, type Page } from "./client";
import type { Initiative } from "./initiatives";

// Mirrors backend/app/schemas/accounts.py. Accounts and contacts are shared master
// data; derived fields (lifecycle, engagement, customer value, ...) are read-only.

export type AccountStatus = "Fresh" | "Approved" | "Inactive";
export const ACCOUNT_STATUSES: AccountStatus[] = ["Fresh", "Approved", "Inactive"];
export type LifecycleStatus = "Prospect" | "Lead" | "Opportunity" | "Customer";
export const LIFECYCLE_STATUSES: LifecycleStatus[] = ["Prospect", "Lead", "Opportunity", "Customer"];
export type EngagementStatus = "Active" | "Dormant";
export type ContactStatus = "Active" | "Inactive";

export type Account = {
  id: string;
  code: string;
  name: string;
  // Server-derived: name without legal suffixes (suggested initiative names).
  short_name: string;
  owner_id: string;
  owner_name: string;
  account_type_id: string | null;
  account_type: string;
  parent_account_id: string | null;
  parent_account_name: string;
  hq: string | null;
  geography_id: string | null;
  geography_name: string;
  region_id: string | null;
  region_name: string;
  vertical_value_id: string | null;
  vertical_name: string;
  phone: string | null;
  website: string | null;
  currency: string;
  billing_address: string | null;
  description: string | null;
  is_strategic: boolean;
  account_status: AccountStatus;
  lifecycle_status: LifecycleStatus;
  engagement_status: EngagementStatus;
  last_interaction_date: string | null;
  verified_customer_since: string | null;
  customer_value: number;
  open_order_value: number;
  first_order_date: string | null;
  last_order_date: string | null;
  customer_since: string | null;
  last_won_date: string | null;
  open_pipeline: number;
  weighted_pipeline: number;
  open_opportunity_count: number;
  open_order_count: number;
  /** Closed Won initiatives (USD) closed in the current financial year (`current_fy`). */
  won_this_fy: number;
  won_this_fy_count: number;
  current_fy: string;
  contact_count: number;
  order_value_by_fy: { fy: string; value: number }[];
  /** Review A1: awaiting_approval | won_draft_orders | no_recent_interaction. */
  attention_reasons: AttentionReason[];
  days_since_interaction: number;
  /** Review A6: an Active contact holds a key Contact Role. */
  has_key_contact: boolean;
  can_edit: boolean;
  created_at: string;
  updated_at: string;
};

export type AttentionReason = "awaiting_approval" | "won_draft_orders" | "no_recent_interaction";
/** The list's row flag: says what to do, not only what is wrong (review item 3). */
export function attentionFlag(reason: AttentionReason, a: Pick<Account, "days_since_interaction">): string {
  switch (reason) {
    case "awaiting_approval":
      return "Waiting for approval · can't be used in initiatives yet";
    case "won_draft_orders":
      return "Won deal with a draft order · confirm the PO";
    case "no_recent_interaction":
      return `No interaction for ${a.days_since_interaction} days`;
  }
}

export type AccountSummary = {
  cards: { all: number; customers: number; prospects: number; strategic: number; attention: number };
  count: number;
  open_pipeline: number;
  customer_value: number;
};

export type AccountPayload = {
  name: string;
  owner_id?: string | null;
  account_type_id?: string | null;
  parent_account_id?: string | null;
  hq?: string | null;
  geography_id?: string | null;
  region_id?: string | null;
  vertical_value_id?: string | null;
  phone?: string | null;
  website?: string | null;
  currency?: string;
  billing_address?: string | null;
  description?: string | null;
  is_strategic?: boolean;
  verified_customer_since?: string | null;
  ignore_duplicates?: boolean;
};

export type Duplicate = { id: string; code: string; name: string; reason: string; status: string; detail?: string };

export type Contact = {
  id: string;
  code: string;
  account_id: string;
  account_name: string;
  account_status: AccountStatus | null;
  first_name: string;
  last_name: string;
  full_name: string;
  designation: string | null;
  department_id: string | null;
  department: string;
  email: string | null;
  mobile: string | null;
  office_phone: string | null;
  account_role_id: string | null;
  account_role: string;
  status: ContactStatus;
  remarks: string | null;
  selectable: boolean;
  /** Labels of the Contact Roles held by Active contacts at the account, and whether one is a key role. */
  account_covered_roles: string[];
  account_has_key_contact: boolean;
  created_at: string;
  updated_at: string;
};

export type ContactPayload = {
  account_id: string;
  first_name: string;
  last_name: string;
  designation?: string | null;
  department_id?: string | null;
  email?: string | null;
  mobile?: string | null;
  office_phone?: string | null;
  account_role_id?: string | null;
  status?: ContactStatus;
  remarks?: string | null;
  ignore_duplicates?: boolean;
};

const KEY = ["accounts"] as const;
const CONTACTS = ["contacts"] as const;

export function useAccounts(f: UrlFilter, skip: number, limit: number) {
  return useQuery({
    queryKey: [...KEY, "list", toQuery(f).toString(), skip, limit],
    queryFn: () => {
      const p = toQuery(f);
      p.set("skip", String(skip));
      p.set("limit", String(limit));
      return api.get<Page<Account>>(`/accounts?${p.toString()}`);
    },
    placeholderData: keepPreviousData,
  });
}

export const fetchAccounts = (search: string, limit = 25, selectable = false) => {
  const p = new URLSearchParams({ limit: String(limit) });
  if (search) p.set("search", search);
  if (selectable) p.set("selectable", "true");
  return api.get<Page<Account>>(`/accounts?${p.toString()}`);
};
export const fetchAccount = (id: string) => api.get<Account>(`/accounts/${id}`);

export function useAccount(id: string) {
  return useQuery({ queryKey: [...KEY, "one", id], queryFn: () => fetchAccount(id), enabled: !!id });
}

export const fetchAccountDuplicates = (name: string, website?: string, excludeId?: string) => {
  const p = new URLSearchParams({ name });
  if (website) p.set("website", website);
  if (excludeId) p.set("exclude_id", excludeId);
  return api.get<Duplicate[]>(`/accounts/duplicates?${p.toString()}`);
};

/** Review item 13: similar existing accounts while the name is typed (pass a debounced name;
 *  the server matches normalized names, so "Gulf Nat" finds Gulf National Bank). */
export function useAccountDuplicates(name: string, excludeId?: string) {
  const term = name.trim();
  return useQuery({
    queryKey: [...KEY, "duplicates", term.toLowerCase(), excludeId ?? ""],
    queryFn: () => fetchAccountDuplicates(term, undefined, excludeId),
    enabled: term.length >= 3,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });
}

export function useContacts(f: UrlFilter, skip: number, limit: number, enabled = true) {
  return useQuery({
    enabled,
    queryKey: [...CONTACTS, "list", toQuery(f).toString(), skip, limit],
    queryFn: () => {
      const p = toQuery(f);
      p.set("skip", String(skip));
      p.set("limit", String(limit));
      return api.get<Page<Contact>>(`/contacts?${p.toString()}`);
    },
    placeholderData: keepPreviousData,
  });
}

export const fetchContacts = (search: string, accountId?: string, limit = 25, selectable = false) => {
  const p = new URLSearchParams({ limit: String(limit) });
  if (search) p.set("search", search);
  if (accountId) p.set("account_id", accountId);
  if (selectable) p.set("selectable", "true");
  return api.get<Page<Contact>>(`/contacts?${p.toString()}`);
};

/** Card counts and totals of the filtered Accounts list (server-side, review A2). */
export function useAccountSummary(f: UrlFilter) {
  const p = toQuery(f);
  return useQuery({ queryKey: [...KEY, "summary", p.toString()], queryFn: () => api.get<AccountSummary>(`/accounts/summary?${p.toString()}`) });
}

/** Approved accounts with no Active contact in a key role (review A6). */
export function useContactCoverage() {
  return useQuery({ queryKey: [...CONTACTS, "coverage"], queryFn: () => api.get<{ gap_accounts: number }>("/contacts/coverage") });
}

/** The initiatives a contact is linked to that the caller may see (review C3). */
export function useContactInitiatives(id: string) {
  return useQuery({ queryKey: [...CONTACTS, "initiatives", id], queryFn: () => api.get<Initiative[]>(`/contacts/${id}/initiatives`) });
}

export function useContact(id: string) {
  return useQuery({ queryKey: [...CONTACTS, "one", id], queryFn: () => api.get<Contact>(`/contacts/${id}`) });
}

function useInvalidating<V, R>(fn: (v: V) => Promise<R>) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => queryClient.invalidateQueries() });
}

export const useCreateAccount = () => useInvalidating((p: AccountPayload) => api.post<Account>("/accounts", p));
export const useUpdateAccount = () =>
  useInvalidating(({ id, ...p }: { id: string } & Partial<AccountPayload>) => api.patch<Account>(`/accounts/${id}`, p));
export const useChangeAccountStatus = () =>
  useInvalidating(({ id, ...p }: { id: string; status: AccountStatus; remarks?: string | null }) =>
    api.post<Account>(`/accounts/${id}/status`, p)
  );
export const useDeleteAccount = () => useInvalidating((id: string) => api.delete<void>(`/accounts/${id}`));
export const useCreateContact = () => useInvalidating((p: ContactPayload) => api.post<Contact>("/contacts", p));
export const useUpdateContact = () =>
  useInvalidating(({ id, ...p }: { id: string } & Partial<ContactPayload>) => api.patch<Contact>(`/contacts/${id}`, p));
export const useDeleteContact = () => useInvalidating((id: string) => api.delete<void>(`/contacts/${id}`));

/** Potential duplicates returned by a 409 POSSIBLE_DUPLICATE. */
export function duplicatesOf(detail: unknown): Duplicate[] {
  if (detail && typeof detail === "object" && "duplicates" in detail) return (detail as { duplicates: Duplicate[] }).duplicates;
  return [];
}
