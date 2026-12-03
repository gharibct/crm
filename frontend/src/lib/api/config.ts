import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "./client";

// Mirrors backend/app/schemas/config.py. The whole bundle is fetched once and
// cached; every admin mutation invalidates everything so forms, filters and
// labels pick up new sub-stages and list values immediately.

// Which module a configured sub-stage belongs to (Prospect was folded into Lead, decision 2026-11-27).
export const MAIN_STATUSES = ["Lead", "Opportunity"] as const;
export type MainStatus = (typeof MAIN_STATUSES)[number];
export type StageType = "open" | "won" | "lost";
export const FUNNEL_CODES = ["L3", "L2", "L1", "L0", "L0-X", "Lost"] as const;
export type FunnelCode = (typeof FUNNEL_CODES)[number];

export const LOOKUP_CATEGORIES = [
  "LOSS_REASON",
  "ACTIVITY_TYPE",
  "ACTIVITY_PURPOSE",
  "LEAD_SOURCE",
  "LEAD_TYPE",
  "BUSINESS_CATEGORY",
  "CONTRIBUTOR_ROLE",
  "CONTACT_ROLE",
  "ACCOUNT_TYPE",
  "HOLD_REASON",
  "SALES_ITEM_CATEGORY",
  "REVENUE_STREAM",
  "PAYMENT_TERM",
  "TASK_TEMPLATE",
  "DEPARTMENT",
] as const;
export type LookupCategory = (typeof LOOKUP_CATEGORIES)[number];
export const LOOKUP_LABELS: Record<LookupCategory, string> = {
  LOSS_REASON: "Loss reasons",
  ACTIVITY_TYPE: "Activity types",
  ACTIVITY_PURPOSE: "Activity purposes",
  LEAD_SOURCE: "Lead sources",
  LEAD_TYPE: "Lead types",
  BUSINESS_CATEGORY: "Business categories",
  CONTRIBUTOR_ROLE: "Contribution roles",
  CONTACT_ROLE: "Contact roles",
  ACCOUNT_TYPE: "Account types",
  HOLD_REASON: "Hold reasons",
  SALES_ITEM_CATEGORY: "Sale item types",
  REVENUE_STREAM: "Revenue streams (also the revenue types)",
  PAYMENT_TERM: "Payment terms",
  TASK_TEMPLATE: "Task templates",
  DEPARTMENT: "Contact departments",
};

export type Currency = { id: string; code: string; symbol: string; rate_to_usd: number; is_active: boolean };
export type FinancialYear = { id: string; label: string; start_date: string; end_date: string; is_active: boolean };
export type SubStage = {
  id: string;
  main_status: MainStatus;
  name: string;
  description: string | null;
  sort_order: number;
  probability: number;
  stage_type: StageType;
  funnel_code: FunnelCode | null;
  color: string;
  close_date_required: boolean;
  business_category_required: boolean;
  line_items_required: boolean;
  /** Activity purpose suggested when logging on an opportunity in this sub-stage. */
  activity_purpose_id: string | null;
  is_active: boolean;
};
export type Lookup = {
  id: string;
  category: LookupCategory;
  label: string;
  description: string | null;
  sort_order: number;
  is_interaction: boolean;
  /** CONTACT_ROLE only: an Approved account should have an Active contact in a key role. */
  is_key_role: boolean;
  is_active: boolean;
};
export type Settings = {
  company_name: string;
  reporting_currency: string;
  current_fy_id: string | null;
  engagement_inactivity_months: number;
  /** "Need attention": no interaction for more than this many days. */
  account_stale_days: number;
};
export type ConfigBundle = {
  settings: Settings;
  currencies: Currency[];
  financial_years: FinancialYear[];
  sub_stages: SubStage[];
  lookups: Lookup[];
};

const KEY = ["config"] as const;

export function useConfig() {
  return useQuery({ queryKey: KEY, queryFn: () => api.get<ConfigBundle>("/config"), staleTime: 5 * 60_000 });
}

function useConfigMutation<V, R>(fn: (vars: V) => Promise<R>) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => queryClient.invalidateQueries() });
}

export const useUpdateSettings = () =>
  useConfigMutation((p: Partial<Omit<Settings, "reporting_currency">>) => api.put("/config/settings", p));
export const useCreateCurrency = () =>
  useConfigMutation((p: { code: string; symbol: string; rate_to_usd: number }) => api.post("/config/currencies", p));
export const useUpdateCurrency = () =>
  useConfigMutation(({ id, ...p }: { id: string } & Partial<Currency>) => api.patch(`/config/currencies/${id}`, p));
export const useCreateFinancialYear = () =>
  useConfigMutation((p: { label: string; start_date: string; end_date: string }) => api.post("/config/financial-years", p));
export const useUpdateFinancialYear = () =>
  useConfigMutation(({ id, ...p }: { id: string } & Partial<FinancialYear>) => api.patch(`/config/financial-years/${id}`, p));
export const useCreateSubStage = () =>
  useConfigMutation((p: { main_status: MainStatus; name: string; description?: string | null; probability: number; funnel_code?: FunnelCode | null; color?: string; close_date_required?: boolean; business_category_required?: boolean; line_items_required?: boolean }) =>
    api.post("/config/sub-stages", p)
  );
export const useUpdateSubStage = () =>
  useConfigMutation(({ id, ...p }: { id: string } & Partial<SubStage>) => api.patch(`/config/sub-stages/${id}`, p));
export const useReorderSubStages = () => useConfigMutation((ids: string[]) => api.put("/config/sub-stages/order", { ids }));
export const useCreateLookup = () =>
  useConfigMutation((p: { category: LookupCategory; label: string; description?: string | null; is_interaction?: boolean; is_key_role?: boolean }) =>
    api.post("/config/lookups", p)
  );
export const useUpdateLookup = () =>
  useConfigMutation(({ id, ...p }: { id: string; label?: string; description?: string | null; is_active?: boolean; is_interaction?: boolean; is_key_role?: boolean }) =>
    api.patch(`/config/lookups/${id}`, p)
  );

// --- Helpers over the bundle -------------------------------------------------------

export const lookupsOf = (cfg: ConfigBundle | undefined, category: LookupCategory, includeInactive = false) =>
  (cfg?.lookups ?? []).filter((l) => l.category === category && (includeInactive || l.is_active));

export function lookupLabel(cfg: ConfigBundle | undefined, id: string | null | undefined): string {
  if (!id) return "—";
  return cfg?.lookups.find((l) => l.id === id)?.label ?? "—";
}

export const stageById = (cfg: ConfigBundle | undefined, id: string | null | undefined) =>
  cfg?.sub_stages.find((s) => s.id === id);

export const stagesOf = (cfg: ConfigBundle | undefined, status: MainStatus, { openOnly = false, includeInactive = false } = {}) =>
  (cfg?.sub_stages ?? []).filter(
    (s) => s.main_status === status && (includeInactive || s.is_active) && (!openOnly || s.stage_type === "open")
  );

/** Fields an Administrator made mandatory from an earlier-or-equal Opportunity sub-stage (mirrors services/opportunities.required_fields). */
export function requiredFields(cfg: ConfigBundle | undefined, stageId: string): Set<string> {
  const out = new Set<string>();
  const target = stageById(cfg, stageId);
  if (!target || target.main_status !== "Opportunity" || target.stage_type === "lost") return out;
  // Required at every open stage (decision 2026-12-02): it dates the system revenue row the pipeline counts.
  if (target.stage_type === "open") out.add("expected_close_date");
  for (const s of stagesOf(cfg, "Opportunity", { includeInactive: true })) {
    if (s.sort_order <= target.sort_order && s.stage_type !== "lost") {
      if (s.close_date_required) out.add("expected_close_date");
      if (s.business_category_required) out.add("business_category_id");
      if (s.line_items_required) out.add("line_items");
    }
  }
  return out;
}

export function currentFy(cfg: ConfigBundle | undefined): FinancialYear | undefined {
  if (!cfg) return undefined;
  const today = todayIso();
  return (
    cfg.financial_years.find((f) => f.id === cfg.settings.current_fy_id) ??
    cfg.financial_years.find((f) => f.start_date <= today && today <= f.end_date) ??
    cfg.financial_years[cfg.financial_years.length - 1]
  );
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

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Same arithmetic as backend services/reference.fy_months: keys are '<fy id>|M1'..'|M12' (M1 = the FY's first
 *  month); used by the monthly Sales Targets drill-down. */
export function fyMonths(fy: FinancialYear): Period[] {
  return Array.from({ length: 12 }, (_, m) => {
    const start = addMonths(fy.start_date, m);
    const end = addMonths(fy.start_date, m + 1);
    end.setDate(end.getDate() - 1);
    return { key: `${fy.id}|M${m + 1}`, label: `${MONTH_NAMES[start.getMonth()]} ${start.getFullYear()}`, start: toIso(start), end: toIso(end) };
  });
}

/** Label of any period key ('<fy>', '<fy>|Q2', '<fy>|M5'), for filter chips; undefined when unknown. */
export function periodLabel(cfg: ConfigBundle | undefined, key: string): string | undefined {
  for (const fy of cfg?.financial_years ?? []) {
    if (key === fy.id) return fy.label;
    const hit = [...fyQuarters(fy), ...fyMonths(fy)].find((p) => p.key === key);
    if (hit) return hit.label;
  }
  return undefined;
}

/** The configured financial-year quarter an ISO date falls in (forecast quarter of a close date). */
export function quarterOf(cfg: ConfigBundle | undefined, iso: string): Period | undefined {
  const fy = (cfg?.financial_years ?? []).find((f) => f.start_date <= iso && iso <= f.end_date);
  return fy ? fyQuarters(fy).find((q) => q.start <= iso && iso <= q.end) : undefined;
}

/** Options for a period filter: All, each FY, and its quarters (indented). */
export function periodOptions(cfg: ConfigBundle | undefined): { value: string; label: string }[] {
  const out = [{ value: "", label: "All periods" }];
  for (const fy of cfg?.financial_years ?? []) {
    out.push({ value: fy.id, label: fy.label });
    for (const q of fyQuarters(fy)) out.push({ value: q.key, label: `   ${q.label}` });
  }
  return out;
}

export function currentQuarterNumber(cfg: ConfigBundle | undefined): number | undefined {
  const fy = currentFy(cfg);
  const today = todayIso();
  const idx = fy ? fyQuarters(fy).findIndex((q) => q.start <= today && today <= q.end) : -1;
  return idx >= 0 ? idx + 1 : undefined;
}

export function todayIso(): string {
  return toIso(new Date());
}
