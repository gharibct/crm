import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "./client";

// Mirrors backend/app/schemas/access.py (docs/user-access-data-visibility.md). Every save rebuilds the effective
// data visibility on the server, so lists, dashboards and the session depend on it: mutations invalidate broadly.

// --- Sales Organizations --------------------------------------------------------------------------

export type HierarchyNode = {
  user_id: string;
  full_name: string;
  job_title: string | null;
  role_name: string;
  reports_to_id: string | null;
  is_active: boolean;
  visibility_profile_id: string | null;
  visibility_profile_name: string;
};

export type SalesOrganization = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  head_user_id: string | null;
  head_name: string;
  is_active: boolean;
  member_count: number;
};
export type SalesOrganizationDetail = SalesOrganization & { members: HierarchyNode[] };

export type SalesOrganizationPayload = {
  code: string;
  name: string;
  description: string | null;
  head_user_id: string | null;
  is_active: boolean;
};

export function useSalesOrganizations(enabled = true) {
  return useQuery({
    queryKey: ["access", "sales-organizations"],
    queryFn: () => api.get<SalesOrganization[]>("/sales-organizations"),
    enabled,
  });
}

export function useSalesOrganization(id: string | null) {
  return useQuery({
    queryKey: ["access", "sales-organizations", id],
    queryFn: () => api.get<SalesOrganizationDetail>(`/sales-organizations/${id}`),
    enabled: !!id,
  });
}

// --- Data Visibility Profiles ---------------------------------------------------------------------

export type ProfileValue = { value_id: string; value_name: string; classification_code: string; classification_name: string };

/** A geography or region a profile grants (regions carry their geography). */
export type ProfilePlace = { id: string; name: string; geography_id: string | null };

export type VisibilityProfile = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  hierarchy_visibility: boolean;
  all_data: boolean;
  is_active: boolean;
  values: ProfileValue[];
  /** Classification codes granted with "all values" (every current and future value, e.g. every Product). */
  all_value_classifications: string[];
  /** Every geography and region, including ones added later. */
  all_geographies: boolean;
  geographies: ProfilePlace[];
  regions: ProfilePlace[];
  user_count: number;
  team_count: number;
};

export type VisibilityProfilePayload = {
  code: string;
  name: string;
  description: string | null;
  hierarchy_visibility: boolean;
  all_data: boolean;
  is_active: boolean;
  value_ids: string[];
  all_value_classifications: string[];
  all_geographies: boolean;
  /** A geography covers every region in it. */
  geography_ids: string[];
  region_ids: string[];
};

export function useVisibilityProfiles(enabled = true) {
  return useQuery({
    queryKey: ["access", "visibility-profiles"],
    queryFn: () => api.get<VisibilityProfile[]>("/visibility-profiles"),
    enabled,
  });
}

// --- Corporate Teams ------------------------------------------------------------------------------

export type TeamMember = { user_id: string; full_name: string; is_active: boolean };

export type CorporateTeam = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  visibility_profile_id: string | null;
  visibility_profile_name: string;
  is_active: boolean;
  members: TeamMember[];
};

export type CorporateTeamPayload = {
  code: string;
  name: string;
  description: string | null;
  visibility_profile_id: string | null;
  is_active: boolean;
  member_ids: string[];
};

export function useCorporateTeams() {
  return useQuery({ queryKey: ["access", "corporate-teams"], queryFn: () => api.get<CorporateTeam[]>("/corporate-teams") });
}

// --- Saves ----------------------------------------------------------------------------------------

/** Access changes alter what every screen shows (and the caller's own session flags), so refresh everything. */
function useAccessSave<P, R>(path: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id?: string; body: P }) =>
      id ? api.patch<R>(`${path}/${id}`, body) : api.post<R>(path, body),
    onSuccess: () => queryClient.invalidateQueries(),
  });
}

export const useSaveSalesOrganization = () =>
  useAccessSave<SalesOrganizationPayload, SalesOrganizationDetail>("/sales-organizations");
export const useSaveVisibilityProfile = () =>
  useAccessSave<VisibilityProfilePayload, VisibilityProfile>("/visibility-profiles");
export const useSaveCorporateTeam = () => useAccessSave<CorporateTeamPayload, CorporateTeam>("/corporate-teams");

// --- Sales Organization hierarchy members ------------------------------------------------------------

export type OrgMemberPayload = { reports_to_id?: string | null; visibility_profile_id?: string | null };

/** Add (no userId on the member yet), update or remove one member of an organization's hierarchy. */
export function useOrgMember(orgId: string) {
  const queryClient = useQueryClient();
  const base = `/sales-organizations/${orgId}/members`;
  const onSuccess = () => queryClient.invalidateQueries();
  return {
    add: useMutation({
      mutationFn: (body: OrgMemberPayload & { user_id: string }) => api.post<SalesOrganizationDetail>(base, body),
      onSuccess,
    }),
    update: useMutation({
      mutationFn: ({ userId, body }: { userId: string; body: OrgMemberPayload }) =>
        api.patch<SalesOrganizationDetail>(`${base}/${userId}`, body),
      onSuccess,
    }),
    remove: useMutation({
      mutationFn: (userId: string) => api.delete<SalesOrganizationDetail>(`${base}/${userId}`),
      onSuccess,
    }),
  };
}
