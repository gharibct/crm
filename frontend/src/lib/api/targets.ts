import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";

import { api, type Page } from "./client";
import { fetchAll } from "./paging";

// Mirrors backend/app/schemas/target.py: one target per FY + month for exactly one dimension value
// (a geography, region, salesperson or classification value); a quarter's target is the sum of its months
// and the year the sum of all twelve (decision 2026-11-23). Dimensions are independent and never summed;
// there are no sales team targets. Achievement figures are USD; achievement_pct null = N/A.
// Each target has a type (decision 2026-12-11): Sales targets are measured on whole won deal values at the actual
// close date, Revenue targets on won revenue rows at their revenue dates.

export type TargetType = "sales" | "revenue";

export const TARGET_TYPE_LABELS: Record<TargetType, string> = { sales: "Sales", revenue: "Revenue" };

export type TargetDimension =
  "geography" | "region" | "salesperson" | "classification";

export const DIMENSION_LABELS: Record<
  Exclude<TargetDimension, "classification">,
  string
> = {
  geography: "Geography",
  region: "Region",
  salesperson: "Salesperson",
};

export type Target = {
  id: string;
  code: string;
  fy_id: string;
  fy_label: string;
  target_type: TargetType;
  month: number; // 1..12, month of the FY
  quarter: number; // derived from month
  period_label: string;
  dimension: TargetDimension;
  value_id: string;
  value_label: string;
  classification_id: string | null;
  classification_name: string;
  target_value: number;
  currency: string;
  remarks: string | null;
  target_usd: number;
  achievement_usd: number;
  achievement_l0x_usd: number;
  achievement_pct: number | null;
  variance_usd: number;
  won_count: number;
  can_edit: boolean;
};

/** One FY month of a plan row (what planners enter). */
export type PlanMonth = {
  month: number;
  label: string; // "Apr 2026"
  start: string;
  end: string;
  target_id: string | null;
  code: string;
  target_value: number | null;
  currency: string | null;
  remarks: string | null;
  target_usd: number | null;
  achievement_usd: number; // L0 + L0-X
  achievement_l0x_usd: number;
  achievement_pct: number | null;
  won_count: number;
};

/** A quarter of a plan row: the sum of its months (in their currency when they share one, else USD). */
export type PlanQuarter = {
  quarter: number;
  target_value: number | null;
  currency: string | null;
  target_usd: number | null;
  achievement_usd: number;
  achievement_l0x_usd: number;
  achievement_pct: number | null;
  won_count: number;
};

export type PlanRow = {
  value_id: string;
  label: string;
  sub: string;
  is_active: boolean;
  months: PlanMonth[];
  quarters: PlanQuarter[];
  annual_target_usd: number | null;
  annual_achievement_usd: number;
  annual_achievement_l0x_usd: number;
  achievement_pct: number | null;
  can_edit: boolean;
};

export type PlanQuery = {
  target_type: TargetType;
  fy_id: string;
  dimension: TargetDimension;
  classification_id?: string;
  search?: string;
  skip: number;
  limit: number;
};

export type PlanCellChange = {
  value_id: string;
  month: number;
  target_value: number | null; // null deletes the month's target
  remarks?: string | null; // applied only when sent
};

export type PlanSave = {
  target_type: TargetType;
  fy_id: string;
  dimension: TargetDimension;
  classification_id?: string;
  currency: string;
  cells: PlanCellChange[];
};

const KEY = ["targets"] as const;

/** One page of the plan grid: every value of a dimension with its monthly targets, quarter sums and bookings. */
export function useTargetPlan(q: PlanQuery) {
  const p = new URLSearchParams({
    target_type: q.target_type,
    fy_id: q.fy_id,
    dimension: q.dimension,
    skip: String(q.skip),
    limit: String(q.limit),
  });
  if (q.classification_id) p.set("classification_id", q.classification_id);
  if (q.search) p.set("search", q.search);
  const qs = p.toString();
  return useQuery({
    queryKey: [...KEY, "plan", qs],
    queryFn: () => api.get<Page<PlanRow>>(`/targets/plan?${qs}`),
    enabled:
      !!q.fy_id && (q.dimension !== "classification" || !!q.classification_id),
    placeholderData: keepPreviousData,
  });
}

// Targets feed the dashboards and reports, so every change refreshes all cached server state.
function useInvalidating<V, R>(fn: (v: V) => Promise<R>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => queryClient.invalidateQueries(),
  });
}

export const useSaveTargetPlan = () =>
  useInvalidating((p: PlanSave) =>
    api.put<{ changed: number }>("/targets/plan", p),
  );

export function fetchAllPlanRows(q: Omit<PlanQuery, "skip" | "limit">) {
  const p = new URLSearchParams({ target_type: q.target_type, fy_id: q.fy_id, dimension: q.dimension });
  if (q.classification_id) p.set("classification_id", q.classification_id);
  if (q.search) p.set("search", q.search);
  return fetchAll<PlanRow>("/targets/plan", p);
}
