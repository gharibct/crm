import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "./client";

// Mirrors backend/app/schemas/org.py. The tree is small (tens of units), so it
// is fetched whole and walked client-side.

export type OrgUnit = {
  id: string;
  name: string;
  code: string;
  parent_id: string | null;
  description: string | null;
  is_active: boolean;
  manager_ids: string[];
  member_ids: string[];
};

export type OrgUnitPayload = {
  name: string;
  code: string;
  parent_id: string | null;
  description?: string | null;
  is_active?: boolean;
  manager_ids: string[];
  member_ids: string[];
};

const KEY = ["org-units"] as const;

export function useOrgUnits() {
  return useQuery({ queryKey: KEY, queryFn: () => api.get<OrgUnit[]>("/org-units"), staleTime: 5 * 60_000 });
}

function useOrgMutation<V, R>(fn: (vars: V) => Promise<R>) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => queryClient.invalidateQueries() });
}

export const useCreateOrgUnit = () => useOrgMutation((p: OrgUnitPayload) => api.post<OrgUnit>("/org-units", p));
export const useUpdateOrgUnit = () =>
  useOrgMutation(({ id, ...p }: { id: string } & Partial<OrgUnitPayload>) => api.patch<OrgUnit>(`/org-units/${id}`, p));
export const useSetAssignments = () =>
  useOrgMutation(({ userId, ...p }: { userId: string; member_unit_ids: string[]; managed_unit_ids: string[] }) =>
    api.put(`/org-units/assignments/${userId}`, p)
  );

/** Root-to-unit path, cycle-safe. */
export function unitPath(units: OrgUnit[], id: string | null | undefined): OrgUnit[] {
  const out: OrgUnit[] = [];
  const seen = new Set<string>();
  let cur = units.find((u) => u.id === id);
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    out.unshift(cur);
    cur = units.find((u) => u.id === cur!.parent_id);
  }
  return out;
}

export function unitPathLabel(units: OrgUnit[], id: string | null | undefined): string {
  return unitPath(units, id).map((u) => u.name).join(" › ") || "—";
}

/** Options for unit selects, labelled by full path (units share names across branches). */
export function unitOptions(units: OrgUnit[] | undefined, includeInactive = false) {
  return (units ?? [])
    .filter((u) => includeInactive || u.is_active)
    .map((u) => ({ value: u.id, label: unitPathLabel(units ?? [], u.id) }))
    .sort((a, b) => a.label.localeCompare(b.label));
}
