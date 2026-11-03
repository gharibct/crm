import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "./client";
import type { RoleCode } from "./auth";

// Mirrors backend/app/schemas/config.py. The whole bundle is fetched once and
// cached; every admin mutation invalidates it so forms and filters pick up new
// dimensions, values and stages immediately.

export type StageType = "open" | "won" | "lost";
export const LOOKUP_CATEGORIES = [
  "LOSS_REASON",
  "ACTIVITY_TYPE",
  "ACTIVITY_PURPOSE",
  "LEAD_SOURCE",
  "CONTRIBUTOR_ROLE",
] as const;
export type LookupCategory = (typeof LOOKUP_CATEGORIES)[number];

export type Currency = { id: string; code: string; symbol: string; rate_to_base: number; is_active: boolean };
export type FinancialYear = { id: string; label: string; start_date: string; end_date: string; is_active: boolean };
export type Stage = {
  id: string;
  name: string;
  sort_order: number;
  probability: number;
  stage_type: StageType;
  color: string;
  is_active: boolean;
};
export type Lookup = { id: string; category: LookupCategory; label: string; sort_order: number; is_active: boolean };
export type DimensionValue = { id: string; dimension_id: string; label: string; sort_order: number; is_active: boolean };
export type Dimension = {
  id: string;
  name: string;
  description: string | null;
  sort_order: number;
  is_active: boolean;
  is_mandatory: boolean;
  values: DimensionValue[];
};
export type Settings = {
  company_name: string;
  base_currency: string;
  close_date_required_from_stage_id: string | null;
  current_fy_id: string | null;
  probability_override_roles: RoleCode[];
  planning_roles: RoleCode[];
  org_level_names: string[];
};
export type ConfigBundle = {
  settings: Settings;
  currencies: Currency[];
  financial_years: FinancialYear[];
  stages: Stage[];
  lookups: Lookup[];
  dimensions: Dimension[];
};

const KEY = ["config"] as const;

export function useConfig() {
  return useQuery({ queryKey: KEY, queryFn: () => api.get<ConfigBundle>("/config"), staleTime: 5 * 60_000 });
}

function useConfigMutation<V, R>(fn: (vars: V) => Promise<R>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    // Labels and options appear inside every list/analytics response too.
    onSuccess: () => queryClient.invalidateQueries(),
  });
}

export const useUpdateSettings = () => useConfigMutation((p: Partial<Settings>) => api.put("/config/settings", p));
export const useCreateCurrency = () =>
  useConfigMutation((p: { code: string; symbol: string; rate_to_base: number }) => api.post("/config/currencies", p));
export const useUpdateCurrency = () =>
  useConfigMutation(({ id, ...p }: { id: string } & Partial<Currency>) => api.patch(`/config/currencies/${id}`, p));
export const useCreateFinancialYear = () =>
  useConfigMutation((p: { label: string; start_date: string; end_date: string }) => api.post("/config/financial-years", p));
export const useUpdateFinancialYear = () =>
  useConfigMutation(({ id, ...p }: { id: string } & Partial<FinancialYear>) => api.patch(`/config/financial-years/${id}`, p));
export const useCreateStage = () =>
  useConfigMutation((p: { name: string; probability: number; color: string }) => api.post("/config/stages", p));
export const useUpdateStage = () =>
  useConfigMutation(({ id, ...p }: { id: string } & Partial<Stage>) => api.patch(`/config/stages/${id}`, p));
export const useReorderStages = () => useConfigMutation((ids: string[]) => api.put("/config/stages/order", { ids }));
export const useCreateLookup = () =>
  useConfigMutation((p: { category: LookupCategory; label: string }) => api.post("/config/lookups", p));
export const useUpdateLookup = () =>
  useConfigMutation(({ id, ...p }: { id: string; label?: string; is_active?: boolean }) => api.patch(`/config/lookups/${id}`, p));
export const useCreateDimension = () =>
  useConfigMutation((p: { name: string; description?: string | null; is_mandatory: boolean; values: string[] }) =>
    api.post<Dimension>("/config/dimensions", p)
  );
export const useUpdateDimension = () =>
  useConfigMutation(({ id, ...p }: { id: string } & Partial<Omit<Dimension, "values">>) =>
    api.patch(`/config/dimensions/${id}`, p)
  );
export const useReorderDimensions = () => useConfigMutation((ids: string[]) => api.put("/config/dimensions/order", { ids }));
export const useCreateDimensionValue = () =>
  useConfigMutation(({ dimensionId, label }: { dimensionId: string; label: string }) =>
    api.post(`/config/dimensions/${dimensionId}/values`, { label })
  );
export const useUpdateDimensionValue = () =>
  useConfigMutation(({ dimensionId, id, ...p }: { dimensionId: string; id: string; label?: string; is_active?: boolean }) =>
    api.patch(`/config/dimensions/${dimensionId}/values/${id}`, p)
  );
export const useReorderDimensionValues = () =>
  useConfigMutation(({ dimensionId, ids }: { dimensionId: string; ids: string[] }) =>
    api.put(`/config/dimensions/${dimensionId}/values/order`, { ids })
  );

// --- Helpers over the bundle -------------------------------------------

export const activeDimensions = (cfg: ConfigBundle | undefined) => (cfg?.dimensions ?? []).filter((d) => d.is_active);

export const lookupsOf = (cfg: ConfigBundle | undefined, category: LookupCategory, includeInactive = false) =>
  (cfg?.lookups ?? []).filter((l) => l.category === category && (includeInactive || l.is_active));

export function lookupLabel(cfg: ConfigBundle | undefined, id: string | null | undefined): string {
  if (!id) return "—";
  return cfg?.lookups.find((l) => l.id === id)?.label ?? "—";
}

export function dimensionValueLabel(cfg: ConfigBundle | undefined, valueId: string | null | undefined): string {
  if (!valueId) return "—";
  for (const d of cfg?.dimensions ?? []) {
    const v = d.values.find((x) => x.id === valueId);
    if (v) return v.label;
  }
  return "—";
}

export const stageById = (cfg: ConfigBundle | undefined, id: string | null | undefined) =>
  cfg?.stages.find((s) => s.id === id);

export function currentFy(cfg: ConfigBundle | undefined): FinancialYear | undefined {
  if (!cfg) return undefined;
  return cfg.financial_years.find((f) => f.id === cfg.settings.current_fy_id) ?? cfg.financial_years[0];
}

export type Period = { key: string; label: string; start: string; end: string };

function addMonths(iso: string, months: number): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1 + months, d);
}

function toIso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Same arithmetic as backend services/reference.fy_quarters: keys are '<fy id>|Q1'..'|Q4'. */
export function fyQuarters(fy: FinancialYear): Period[] {
  return [0, 1, 2, 3].map((q) => {
    const end = addMonths(fy.start_date, (q + 1) * 3);
    end.setDate(end.getDate() - 1);
    return { key: `${fy.id}|Q${q + 1}`, label: `Q${q + 1} ${fy.label}`, start: toIso(addMonths(fy.start_date, q * 3)), end: toIso(end) };
  });
}

/** Options for a period filter: All, each FY, and its quarters (indented). */
export function periodOptions(cfg: ConfigBundle | undefined): { value: string; label: string }[] {
  const out = [{ value: "", label: "All periods" }];
  for (const fy of cfg?.financial_years ?? []) {
    out.push({ value: fy.id, label: fy.label });
    for (const q of fyQuarters(fy)) out.push({ value: q.key, label: `   ${q.label}` });
  }
  return out;
}

export function periodLabel(cfg: ConfigBundle | undefined, key: string | undefined): string {
  if (!key) return "All periods";
  return periodOptions(cfg).find((o) => o.value === key)?.label.trim() ?? key;
}

/** The FY quarter containing today, if any. */
export function currentQuarter(cfg: ConfigBundle | undefined): Period | undefined {
  const fy = currentFy(cfg);
  const today = toIso(new Date());
  return fy ? fyQuarters(fy).find((q) => q.start <= today && today <= q.end) : undefined;
}

export function todayIso(): string {
  return toIso(new Date());
}
