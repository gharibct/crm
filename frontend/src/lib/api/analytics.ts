import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { api } from "./client";
import { filterKey, filterToParams, type OppFilter } from "./opportunities";

// Mirrors backend/app/schemas/analytics.py. Figures are base currency and cover
// only the opportunities the caller can see.

export type PipelineSummary = {
  open_value: number;
  weighted_value: number;
  open_count: number;
  won_value: number;
  won_count: number;
  lost_value: number;
  lost_count: number;
};
export type StageBucket = { stage_id: string; name: string; color: string; count: number; value: number; weighted: number };
export type QuarterBucket = { key: string; label: string; open: number; weighted: number; won: number };
export type BreakdownRow = { key: string; label: string; open: number; weighted: number; won: number; count: number };
export type DealRow = {
  id: string;
  code: string;
  name: string;
  account_name: string;
  owner_name: string;
  stage_name: string;
  stage_color: string;
  value_base: number;
  expected_close_date: string | null;
  reason: "overdue" | "no_close_date" | "closing_soon" | null;
};
export type PipelineAnalytics = {
  summary: PipelineSummary;
  by_stage: StageBucket[];
  by_quarter: QuarterBucket[];
  breakdown: BreakdownRow[];
  top_open: DealRow[];
  attention: DealRow[];
};

export function usePipeline(f: OppFilter, by: string) {
  return useQuery({
    queryKey: ["analytics", "pipeline", filterKey(f), by],
    queryFn: () => {
      const p = filterToParams(f);
      p.set("by", by);
      return api.get<PipelineAnalytics>(`/analytics/pipeline?${p.toString()}`);
    },
    placeholderData: keepPreviousData,
  });
}

export type ReportColumn = { key: string; label: string; kind: "text" | "number" | "money" | "pct" };
export type ReportResult = {
  title: string;
  description: string;
  kpis: { label: string; value: string; sub: string | null }[];
  columns: ReportColumn[];
  rows: (Record<string, string | number> & { drill?: Record<string, string | string[]> })[];
  chart_keys: string[];
  options: { value: string; label: string }[];
};

export function useReportList() {
  return useQuery({
    queryKey: ["reports", "list"],
    queryFn: () => api.get<{ id: string; title: string }[]>("/reports"),
    staleTime: Infinity,
  });
}

export function useReport(id: string, fyId: string | undefined, by: string | undefined) {
  return useQuery({
    queryKey: ["reports", id, fyId ?? "", by ?? ""],
    queryFn: () => {
      const p = new URLSearchParams();
      if (fyId) p.set("fy_id", fyId);
      if (by) p.set("by", by);
      return api.get<ReportResult>(`/reports/${id}?${p.toString()}`);
    },
    enabled: !!id,
    placeholderData: keepPreviousData,
  });
}
