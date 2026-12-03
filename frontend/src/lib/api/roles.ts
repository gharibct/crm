import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "./client";

// Mirrors backend schemas/roles.py. Roles are configuration: a role grants functional permissions only
// (backend/app/core/permissions.py); which records a user sees is decided by the access configuration.
export type PermissionInfo = { code: string; label: string };
export type PermissionGroup = { key: string; label: string; permissions: PermissionInfo[] };

export type RoleDetail = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  is_active: boolean;
  permissions: string[];
  user_count: number;
};

export type RolePayload = {
  code?: string;
  name: string;
  description?: string | null;
  is_active: boolean;
  permissions: string[];
};

export function usePermissionCatalog() {
  return useQuery({
    queryKey: ["roles", "permissions"],
    queryFn: () => api.get<PermissionGroup[]>("/roles/permissions"),
    staleTime: Infinity,
  });
}

export function useRoleDetail(id: string | null | undefined) {
  return useQuery({
    queryKey: ["roles", "detail", id],
    queryFn: () => api.get<RoleDetail>(`/roles/${id}`),
    enabled: !!id,
  });
}

/** Fetches a role's detail on demand (the "Work as" switch needs its permissions once). */
export function useFetchRoleDetail() {
  const queryClient = useQueryClient();
  return (id: string) =>
    queryClient.fetchQuery({ queryKey: ["roles", "detail", id], queryFn: () => api.get<RoleDetail>(`/roles/${id}`) });
}

export function useSaveRole() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id?: string; body: RolePayload }) =>
      id ? api.put<RoleDetail>(`/roles/${id}`, body) : api.post<RoleDetail>("/roles", body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["roles"] }),
  });
}
