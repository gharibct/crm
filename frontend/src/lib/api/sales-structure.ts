import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "./client";

// Mirrors backend/app/schemas/sales_structure.py. Shared reference data: one
// bundle (geographies, regions, teams, classifications with values), cached.

export type Geography = {
  id: string;
  code: string;
  name: string;
  head_id: string | null;
  head_name: string;
  description: string | null;
  is_active: boolean;
};
export type Region = Geography & { geography_id: string };
export type SalesTeam = {
  id: string;
  code: string;
  name: string;
  manager_id: string;
  manager_name: string;
  description: string | null;
  is_active: boolean;
  member_ids: string[];
  member_names: string[];
};
export type ClassificationValue = {
  id: string;
  classification_id: string;
  code: string;
  name: string;
  description: string | null;
  sort_order: number;
  is_active: boolean;
  parent_value_ids: string[];
};
export type Classification = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  sort_order: number;
  is_mandatory: boolean;
  depends_on_id: string | null;
  is_active: boolean;
  values: ClassificationValue[];
};
export type SalesStructure = {
  geographies: Geography[];
  regions: Region[];
  teams: SalesTeam[];
  classifications: Classification[];
};

const KEY = ["sales-structure"] as const;

export function useSalesStructure() {
  return useQuery({ queryKey: KEY, queryFn: () => api.get<SalesStructure>("/sales-structure"), staleTime: 5 * 60_000 });
}

function useStructureMutation<V, R>(fn: (vars: V) => Promise<R>) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => queryClient.invalidateQueries() });
}

type GeoPayload = { code: string; name: string; head_id: string; description?: string | null; is_active?: boolean };
export const useSaveGeography = () =>
  useStructureMutation(({ id, ...p }: { id?: string } & Partial<GeoPayload>) =>
    id ? api.patch(`/sales-structure/geographies/${id}`, p) : api.post("/sales-structure/geographies", p)
  );
export const useSaveRegion = () =>
  useStructureMutation(({ id, ...p }: { id?: string } & Partial<GeoPayload & { geography_id: string }>) =>
    id ? api.patch(`/sales-structure/regions/${id}`, p) : api.post("/sales-structure/regions", p)
  );
export const useSaveTeam = () =>
  useStructureMutation(
    ({ id, ...p }: { id?: string; code?: string; name?: string; manager_id?: string; description?: string | null; is_active?: boolean; member_ids?: string[] }) =>
      id ? api.patch(`/sales-structure/teams/${id}`, p) : api.post("/sales-structure/teams", p)
  );
export const useSaveClassification = () =>
  useStructureMutation(
    ({ id, ...p }: { id?: string; code?: string; name?: string; description?: string | null; is_mandatory?: boolean; depends_on_id?: string | null; is_active?: boolean }) =>
      id ? api.patch(`/sales-structure/classifications/${id}`, p) : api.post("/sales-structure/classifications", p)
  );
export const useSaveClassificationValue = () =>
  useStructureMutation(
    ({ id, classificationId, ...p }: { id?: string; classificationId: string; code?: string; name?: string; is_active?: boolean; parent_value_ids?: string[] }) =>
      id ? api.patch(`/sales-structure/values/${id}`, p) : api.post(`/sales-structure/classifications/${classificationId}/values`, p)
  );
export const useDeleteClassificationValue = () =>
  useStructureMutation((id: string) => api.delete<void>(`/sales-structure/values/${id}`));

// --- Helpers ---------------------------------------------------------------------

export const activeClassifications = (s: SalesStructure | undefined) => (s?.classifications ?? []).filter((c) => c.is_active);

export function classificationValueName(s: SalesStructure | undefined, valueId: string | null | undefined): string {
  if (!valueId) return "—";
  for (const c of s?.classifications ?? []) {
    const v = c.values.find((x) => x.id === valueId);
    if (v) return v.name;
  }
  return "—";
}

/** Values selectable for a classification given the other choices: active (or already chosen), and when the
 *  classification depends on another, only values linked to the chosen parent value (unlinked = applies to all). */
export function selectableValues(c: Classification, chosen: Record<string, string>, current?: string): ClassificationValue[] {
  const parent = c.depends_on_id ? chosen[c.depends_on_id] : undefined;
  return c.values.filter(
    (v) =>
      (v.is_active || v.id === current) &&
      (!parent || v.parent_value_ids.length === 0 || v.parent_value_ids.includes(parent) || v.id === current)
  );
}

export const byCode = (s: SalesStructure | undefined, code: string) => s?.classifications.find((c) => c.code === code);
