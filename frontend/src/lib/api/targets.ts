import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";

import { api, type Page } from "./client";

// Mirrors backend/app/schemas/target.py: one target per FY + quarter for exactly one dimension value
// (a geography, region, salesperson or classification value). Dimensions are independent and never
// summed; there are no sales team targets. Achievement figures are USD; achievement_pct null = N/A.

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
  quarter: number;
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
  achievement_pct: number | null;
  variance_usd: number;
  won_count: number;
  can_edit: boolean;
};

export type PlanCell = {
  quarter: number;
  target_id: string | null;
  code: string;
  target_value: number | null;
  currency: string | null;
  remarks: string | null;
  target_usd: number | null;
  achievement_usd: number;
  achievement_pct: number | null;
  won_count: number;
};

export type PlanRow = {
  value_id: string;
  label: string;
  sub: string;
  is_active: boolean;
  quarters: PlanCell[];
  annual_target_usd: number | null;
  annual_achievement_usd: number;
  achievement_pct: number | null;
  can_edit: boolean;
};

export type PlanQuery = {
  fy_id: string;
  dimension: TargetDimension;
  classification_id?: string;
  search?: string;
  skip: number;
  limit: number;
};

export type PlanCellChange = {
  value_id: string;
  quarter: number;
  target_value: number | null; // null deletes the quarter's target
  remarks?: string | null; // applied only when sent
};

export type PlanSave = {
  fy_id: string;
  dimension: TargetDimension;
  classification_id?: string;
  currency: string;
  cells: PlanCellChange[];
};

const KEY = ["targets"] as const;

/** One page of the plan grid: every value of a dimension with its Q1–Q4 targets and bookings. */
export function useTargetPlan(q: PlanQuery) {
  const p = new URLSearchParams({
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
