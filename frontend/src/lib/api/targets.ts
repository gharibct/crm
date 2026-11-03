import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "./client";
import type { OppFilter } from "./opportunities";

// Mirrors backend/app/schemas/target.py. Amounts are base currency.

export type TargetStatus = "Draft" | "Published";

export type Achievement = {
  won_by_quarter: number[];
  open_by_quarter: number[];
  weighted_by_quarter: number[];
  won: number;
  open: number;
  weighted: number;
  pct: number;
  remaining: number;
  coverage: number | null;
};

export type Target = {
  id: string;
  name: string;
  fy_id: string;
  status: TargetStatus;
  annual: number;
  quarters: number[];
  org_unit_id: string | null;
  include_sub_units: boolean;
  salesperson_id: string | null;
  dimensions: Record<string, string>;
  notes: string | null;
  scope_label: string;
  created_by: string;
  created_by_name: string;
  created_at: string;
  updated_at: string;
  achievement: Achievement;
  can_edit: boolean;
};

export type TargetPayload = {
  name: string;
  fy_id: string;
  status: TargetStatus;
  annual: number;
  quarters: number[];
  org_unit_id: string | null;
  include_sub_units: boolean;
  salesperson_id: string | null;
  dimensions: Record<string, string | null>;
  notes?: string | null;
};

export function useTargets(fyId: string | undefined, status?: TargetStatus | "") {
  return useQuery({
    queryKey: ["targets", "list", fyId ?? "", status ?? ""],
    queryFn: () => {
      const p = new URLSearchParams();
      if (fyId) p.set("fy_id", fyId);
      if (status) p.set("status", status);
      return api.get<Target[]>(`/targets?${p.toString()}`);
    },
    enabled: !!fyId,
  });
}

function useInvalidating<V, R>(fn: (v: V) => Promise<R>) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => queryClient.invalidateQueries({ queryKey: ["targets"] }) });
}

export const useCreateTarget = () => useInvalidating((p: TargetPayload) => api.post<Target>("/targets", p));
export const useUpdateTarget = () =>
  useInvalidating(({ id, ...p }: { id: string } & Partial<TargetPayload>) => api.patch<Target>(`/targets/${id}`, p));
export const useDeleteTarget = () => useInvalidating((id: string) => api.delete<void>(`/targets/${id}`));

/** The opportunity filter that lists the deals counted by a target. */
export function targetToFilter(t: Target): OppFilter {
  return {
    owner_id: t.salesperson_id ?? undefined,
    org_unit_id: t.org_unit_id ?? undefined,
    dims: { ...t.dimensions },
  };
}
