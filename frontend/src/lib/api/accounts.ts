import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { toQuery, type UrlFilter } from "@/hooks/use-url-filter";
import { api, type Page } from "./client";
import { fetchAll } from "./paging";
import type { Lead } from "./leads";
import type { Opportunity } from "./opportunities";

// Mirrors backend/app/schemas/accounts.py. Accounts and contacts are shared master
// data; derived fields (lifecycle, engagement, customer value, ...) are read-only.

// Approval workflow (decision 2026-11-24): Fresh -> Pending Approval -> Approved, or Sent Back -> resubmitted.
export type AccountStatus = "Fresh" | "Pending Approval" | "Sent Back" | "Approved" | "Inactive";
export const ACCOUNT_STATUSES: AccountStatus[] = ["Fresh", "Pending Approval", "Sent Back", "Approved", "Inactive"];
/** Only Approved accounts can be used in opportunities, activities and orders. */
export const UNAPPROVED_STATUSES: AccountStatus[] = ["Fresh", "Pending Approval", "Sent Back"];
export type LifecycleStatus = "Prospect" | "Lead" | "Opportunity" | "Customer";
export const LIFECYCLE_STATUSES: LifecycleStatus[] = ["Prospect", "Lead", "Opportunity", "Customer"];
export type EngagementStatus = "Active" | "Dormant";
export type ContactStatus = "Active" | "Inactive";

export type Account = {
  id: string;
  code: string;
  name: string;
  // Server-derived: name without legal suffixes (suggested opportunity names).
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
  /** Closed Won opportunities (USD) closed in the current financial year (`current_fy`). */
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
  /** An account approver of its region (decision 2026-12-11): approve / send back, owner, Strategic, status. */
  can_approve: boolean;
  /** That approver created it and it isn't approved yet: Approve without sending it first. */
  can_approve_directly: boolean;
  /** Approval workflow: when it was last sent for approval, and the reviewer's last remark. */
  submitted_at: string | null;
  review_remarks: string | null;
  created_at: string;
  updated_at: string;
};

export type AttentionReason = "awaiting_approval" | "sent_back" | "won_draft_orders" | "no_recent_interaction";
/** The list's row flag: says what to do, not only what is wrong (review item 3). */
export function attentionFlag(reason: AttentionReason, a: Pick<Account, "days_since_interaction">): string {
  switch (reason) {
    case "awaiting_approval":
      return "Waiting for approval · can't be used in opportunities yet";
    case "sent_back":
      return "Sent back for rework · fix it and send again";
    case "won_draft_orders":
      return "Won deal with a draft order · confirm the PO";
    case "no_recent_interaction":
      return `No interaction for ${a.days_since_interaction} days`;
  }
}

export type AccountSummary = {
  cards: { all: number; customers: number; prospects: number; strategic: number };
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
  ignore_duplicates?: boolean;
  /** Required when the owner changes; kept in the ownership history with the effective date (empty = today). */
  owner_change_reason?: string;
  owner_effective_date?: string;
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
  /** Whoever can edit the contact's account (its owner, their manager, sales leadership). */
  can_edit: boolean;
  /** By account view only: the account's contact count under the same filters (true even when a page splits it). */
  account_group_count: number | null;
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
  remarks?: string | null;
  ignore_duplicates?: boolean;
};

const KEY = ["accounts"] as const;
const CONTACTS = ["contacts"] as const;

/** Columns the Accounts register can be sorted by (server-side, backend ACCOUNT_SORTS). */
export type AccountSort = "name" | "lifecycle" | "owner" | "open_pipeline" | "customer_value" | "last_interaction";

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

/** Where the caller is an account approver: the new-account form enables Owner and Strategic for those regions. */
export type AccountApprovalRegions = { region_ids: string[]; without_region: boolean };
export function useAccountApprovalRegions() {
  return useQuery({ queryKey: [...KEY, "approval-regions"], queryFn: () => api.get<AccountApprovalRegions>("/accounts/approval-regions") });
}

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
    meta: { silent: true }, // typeahead: no centre-screen loader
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
  // Sorting reorders the list only; the cards and totals don't depend on it.
  const p = toQuery(f, ["view", "open", "tab", "sort", "dir"]);
  return useQuery({ queryKey: [...KEY, "summary", p.toString()], queryFn: () => api.get<AccountSummary>(`/accounts/summary?${p.toString()}`) });
}

/** Approved accounts with no Active contact in a key role (review A6). */
/** Contacts tiles: counts with the other filters, not the tiles' own (key role, no role, coverage gap). */
export type ContactSummary = { cards: { all: number; key_role: number; no_role: number; gap: number }; gap_accounts: number };

export function useContactSummary(f: UrlFilter) {
  const p = toQuery(f, ["view", "open", "tab", "sort", "dir"]);
  return useQuery({
    queryKey: [...CONTACTS, "summary", p.toString()],
    queryFn: () => api.get<ContactSummary>(`/contacts/summary?${p.toString()}`),
    placeholderData: keepPreviousData,
  });
}

/** The opportunities a contact is linked to that the caller may see (review C3). */
export function useContactOpportunities(id: string) {
  return useQuery({ queryKey: [...CONTACTS, "opportunities", id], queryFn: () => api.get<Opportunity[]>(`/contacts/${id}/opportunities`) });
}

/** The leads a contact is linked to that the caller may see. */
export function useContactLeads(id: string) {
  return useQuery({ queryKey: [...CONTACTS, "leads", id], queryFn: () => api.get<Lead[]>(`/contacts/${id}/leads`) });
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
export const useSubmitAccount = () => useInvalidating((id: string) => api.post<Account>(`/accounts/${id}/submit`, {}));
export const useApproveAccount = () =>
  useInvalidating(({ id, remarks }: { id: string; remarks?: string | null }) => api.post<Account>(`/accounts/${id}/approve`, { remarks }));
export const useSendBackAccount = () =>
  useInvalidating(({ id, remarks }: { id: string; remarks: string }) => api.post<Account>(`/accounts/${id}/send-back`, { remarks }));
export const useDeleteAccount = () => useInvalidating((id: string) => api.delete<void>(`/accounts/${id}`));
export const useCreateContact = () => useInvalidating((p: ContactPayload) => api.post<Contact>("/contacts", p));
export const useUpdateContact = () =>
  useInvalidating(({ id, ...p }: { id: string } & Partial<ContactPayload>) => api.patch<Contact>(`/contacts/${id}`, p));
/** Mark inactive / reactivate (the contact record's button bar), with an optional reason. */
export const useChangeContactStatus = () =>
  useInvalidating(({ id, ...p }: { id: string; status: ContactStatus; remarks?: string | null }) =>
    api.post<Contact>(`/contacts/${id}/status`, p)
  );
export const useDeleteContact = () => useInvalidating((id: string) => api.delete<void>(`/contacts/${id}`));

/** Potential duplicates returned by a 409 POSSIBLE_DUPLICATE. */
export function duplicatesOf(detail: unknown): Duplicate[] {
  if (detail && typeof detail === "object" && "duplicates" in detail) return (detail as { duplicates: Duplicate[] }).duplicates;
  return [];
}

export const fetchAllAccounts = (f: UrlFilter) => fetchAll<Account>("/accounts", toQuery(f));
export const fetchAllContacts = (f: UrlFilter) => fetchAll<Contact>("/contacts", toQuery(f));
