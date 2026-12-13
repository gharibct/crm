import * as React from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api, type Page } from "./client";
import { fetchAll } from "./paging";

export type Role = { id: string; code: string; name: string; description: string | null; is_active: boolean };

/** How a user's data visibility is established (docs/user-access-data-visibility.md). null = not yet classified. */
export type UserType = "SALES" | "CORPORATE";
export const USER_TYPE_LABELS: Record<UserType, string> = { SALES: "Sales User", CORPORATE: "Corporate User" };

export type User = {
  id: string;
  ldap_username: string;
  full_name: string;
  job_title: string | null;
  email: string;
  role_id: string;
  is_active: boolean;
  // True when a local password is on file (AUTH_TYPE=password). The hash itself is never sent.
  password_set: boolean;
  last_login_at: string | null;
  user_type: UserType | null;
  sales_org_id: string | null;
  reports_to_id: string | null;
  visibility_profile_id: string | null;
};

export type UserPayload = {
  ldap_username: string;
  full_name: string;
  job_title?: string | null;
  email: string;
  role_id: string;
  is_active?: boolean;
  user_type?: UserType | null;
  sales_org_id?: string | null;
  reports_to_id?: string | null;
  visibility_profile_id?: string | null;
};

export function useRoles() {
  return useQuery({
    queryKey: ["roles"],
    queryFn: () => api.get<Role[]>("/roles"),
    staleTime: Infinity,
  });
}

export type UserQuery = {
  search?: string;
  roleCode?: string;
  // "" = everyone.
  active?: "true" | "false" | "";
  skip: number;
  limit: number;
};

// Admin list view: server-side search / role / active filter and paging.
function userParams(q: Omit<UserQuery, "skip" | "limit">): URLSearchParams {
  const params = new URLSearchParams();
  if (q.search?.trim()) params.set("search", q.search.trim());
  if (q.roleCode) params.set("role_code", q.roleCode);
  if (q.active) params.set("is_active", q.active);
  return params;
}

export const fetchAllUsers = (q: Omit<UserQuery, "skip" | "limit">) => fetchAll<User>("/users", userParams(q));

export function useUsers(q: UserQuery) {
  const search = q.search?.trim() ?? "";
  return useQuery({
    queryKey: ["users", "list", search, q.roleCode ?? "", q.active ?? "", q.skip, q.limit] as const,
    queryFn: () => {
      const params = userParams(q);
      params.set("skip", String(q.skip));
      params.set("limit", String(q.limit));
      return api.get<Page<User>>(`/users?${params.toString()}`);
    },
    placeholderData: keepPreviousData,
  });
}

export function useCreateUser() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: UserPayload) => api.post<User>("/users", payload),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["users"] }),
  });
}

export function useUpdateUser() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: Partial<UserPayload> }) =>
      api.put<User>(`/users/${id}`, payload),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["users"] }),
  });
}

export function useSetUserPassword() {
  return useMutation({
    mutationFn: ({ id, password }: { id: string; password: string }) =>
      api.put<void>(`/users/${id}/password`, { password }),
  });
}

// `roleCode` (one) or `roleCodes` (any-of): a user matches if their role is in
// the set. The backend takes a repeatable `role_code` query param.
export type UserSearchOpts = {
  roleCode?: string;
  roleCodes?: readonly string[];
  /** Only Sales Users / Corporate Users (e.g. owners and salespeople are Sales Users). */
  userType?: UserType;
  /** Only Sales Users of this organization (reporting manager pickers). */
  salesOrgId?: string;
  /** Only users who can join this organization's hierarchy (unclassified, or Sales Users of another org). */
  hierarchyCandidateFor?: string;
  /** Only users whose role grants this permission (e.g. "opportunity.create": anyone who can own opportunities). */
  permission?: string;
  /** Only the caller's reporting branch (managers: those in it with reportees); not restricted for an Administrator. */
  team?: "members" | "managers";
  activeOnly?: boolean;
};

function roleCodeList(opts: Pick<UserSearchOpts, "roleCode" | "roleCodes">): string[] {
  if (opts.roleCodes?.length) return [...opts.roleCodes];
  return opts.roleCode ? [opts.roleCode] : [];
}

// Server-side typeahead for ResourcePicker. Empty term => first 20 alphabetical.
// keepPreviousData keeps the old list visible while a new term's request is in flight.
export function useUserSearch(term: string, opts: UserSearchOpts = {}) {
  const { activeOnly = true } = opts;
  const codes = roleCodeList(opts);
  const q = term.trim();
  return useQuery({
    queryKey: ["users", "search", q, codes.join(",") || null, opts.userType ?? null, opts.salesOrgId ?? null, opts.hierarchyCandidateFor ?? null, opts.permission ?? null, opts.team ?? null, activeOnly],
    queryFn: () => {
      const params = new URLSearchParams({ limit: "20" });
      if (q) params.set("search", q);
      if (activeOnly) params.set("is_active", "true");
      for (const c of codes) params.append("role_code", c);
      if (opts.userType) params.set("user_type", opts.userType);
      if (opts.salesOrgId) params.set("sales_org_id", opts.salesOrgId);
      if (opts.hierarchyCandidateFor) params.set("hierarchy_candidate_for", opts.hierarchyCandidateFor);
      if (opts.permission) params.set("permission", opts.permission);
      if (opts.team) params.set("team", opts.team);
      return api.get<Page<User>>(`/users?${params.toString()}`);
    },
    select: (page) => page.items,
    placeholderData: keepPreviousData,
    meta: { silent: true }, // typeahead: no centre-screen loader
    staleTime: 30_000,
  });
}

// Resolve exact users by id: labels for a picker's current value and for list
// columns that only carry owner ids. No is_active filter, so an already-selected
// but since deactivated user still resolves for display.
export function useUsersByIds(ids: readonly (string | null | undefined)[]) {
  const sorted = React.useMemo(
    () => [...new Set(ids.filter((v): v is string => !!v))].sort(),
    [ids],
  );
  return useQuery({
    queryKey: ["users", "by-ids", sorted],
    queryFn: () => api.get<Page<User>>(`/users?ids=${encodeURIComponent(sorted.join(","))}`),
    select: (page) => page.items,
    enabled: sorted.length > 0,
    staleTime: 5 * 60_000,
  });
}

// Imperative equivalents for FilteredCombo wrappers, which need plain promises
// for fetchOptions / resolveSelected rather than hooks.
export async function fetchUserOptions(args: {
  search: string;
  roleCode?: string;
  roleCodes?: readonly string[];
  userType?: UserType;
  permission?: string;
  limit: number;
}): Promise<Page<User>> {
  const params = new URLSearchParams({ limit: String(args.limit), is_active: "true" });
  if (args.search.trim()) params.set("search", args.search.trim());
  for (const c of roleCodeList(args)) params.append("role_code", c);
  if (args.userType) params.set("user_type", args.userType);
  if (args.permission) params.set("permission", args.permission);
  return api.get<Page<User>>(`/users?${params.toString()}`);
}

export async function fetchUserById(id: string): Promise<User | undefined> {
  const page = await api.get<Page<User>>(`/users?ids=${encodeURIComponent(id)}`);
  return page.items[0];
}
