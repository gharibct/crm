import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "./client";

// Mirrors backend/app/schemas/sales_structure.py. Shared reference data: one
// bundle (geographies, regions, classifications with values), cached. Sales teams and geography / region Heads
// were retired 2026-11-28 (the reporting hierarchy replaces them).

export type Geography = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  is_active: boolean;
};
/** A region's account approver (decision 2026-12-11): approves and manages the region's accounts. */
export type RegionApprover = { user_id: string; full_name: string; is_active: boolean };
export type Region = Geography & { geography_id: string; approvers: RegionApprover[] };
export type ClassificationValue = {
  id: string;
  classification_id: string;
  code: string;
  name: string;
  description: string | null;
  sort_order: number;
  is_active: boolean;
  /** One of the classification's type options (e.g. IP / 3rd Party); master data only. */
  value_type: string | null;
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
  capture_level: ClassificationLevel;
  /** CSV of the Type values its values may take ("IP,3rd Party"); blank = values have no Type. */
  type_options: string | null;
  /** System-defined (SBU, Service Offerings, Product): cannot be deleted. */
  is_system: boolean;
  values: ClassificationValue[];
};
/** Where a classification is captured: once on the opportunity header, or on each opportunity line. */
export const CLASSIFICATION_LEVELS = ["Header", "Opportunity Line Item"] as const;
export type ClassificationLevel = (typeof CLASSIFICATION_LEVELS)[number];
export type SalesStructure = {
  geographies: Geography[];
  regions: Region[];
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

type GeoPayload = { code: string; name: string; description?: string | null; is_active?: boolean };
export const useSaveGeography = () =>
  useStructureMutation(({ id, ...p }: { id?: string } & Partial<GeoPayload>) =>
    id ? api.patch(`/sales-structure/geographies/${id}`, p) : api.post("/sales-structure/geographies", p)
  );
export const useSaveRegion = () =>
  useStructureMutation(({ id, ...p }: { id?: string } & Partial<GeoPayload & { geography_id: string; approver_ids: string[] }>) =>
    id ? api.patch(`/sales-structure/regions/${id}`, p) : api.post("/sales-structure/regions", p)
  );
export const useSaveClassification = () =>
  useStructureMutation(
    ({ id, ...p }: { id?: string; code?: string; name?: string; description?: string | null; is_mandatory?: boolean; depends_on_id?: string | null; is_active?: boolean; capture_level?: ClassificationLevel; type_options?: string | null }) =>
      id ? api.patch(`/sales-structure/classifications/${id}`, p) : api.post("/sales-structure/classifications", p)
  );
export const useSaveClassificationValue = () =>
  useStructureMutation(
    ({ id, classificationId, ...p }: { id?: string; classificationId: string; code?: string; name?: string; description?: string | null; is_active?: boolean; value_type?: string | null; parent_value_ids?: string[] }) =>
      id ? api.patch(`/sales-structure/values/${id}`, p) : api.post(`/sales-structure/classifications/${classificationId}/values`, p)
  );
export const useDeleteClassification = () =>
  useStructureMutation((id: string) => api.delete<void>(`/sales-structure/classifications/${id}`));
export const useDeleteClassificationValue = () =>
  useStructureMutation((id: string) => api.delete<void>(`/sales-structure/values/${id}`));

// --- Helpers ---------------------------------------------------------------------

/** The Type values a classification offers for its values (empty = it has no Type). */
export const typeOptions = (c: Classification): string[] => (c.type_options ?? "").split(",").map((o) => o.trim()).filter(Boolean);

export const activeClassifications = (s: SalesStructure | undefined) => (s?.classifications ?? []).filter((c) => c.is_active);
// SBU, Service Offering and Product always sit on the opportunity line (own fields there); leads keep SBU on the header.
export const BUILT_IN_LINE_CODES = ["SBU", "OFFERING", "PRODUCT"];
/** Captured on each opportunity line (decision 2026-12-02: a setting per classification, not a fixed list). */
export const isLineLevel = (c: Classification) => BUILT_IN_LINE_CODES.includes(c.code) || c.capture_level === "Opportunity Line Item";
export const headerClassifications = (s: SalesStructure | undefined) => activeClassifications(s).filter((c) => !isLineLevel(c));
/** Line-level classifications other than SBU / Offering / Product: one extra pick per opportunity line. */
export const extraLineClassifications = (s: SalesStructure | undefined) =>
  activeClassifications(s).filter((c) => isLineLevel(c) && !BUILT_IN_LINE_CODES.includes(c.code));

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
