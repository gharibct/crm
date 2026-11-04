import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { toQuery, type UrlFilter } from "@/hooks/use-url-filter";
import { downloadFile } from "@/lib/download";
import { api, type Page } from "./client";

// Mirrors backend/app/schemas/analytics.py. All money is USD. Every bucket carries
// `drill`: the Sales Initiative list query showing the records behind it.

export type Bucket = {
  key: string;
  label: string;
  count: number;
  value: number;
  weighted: number;
  target: number | null;
  color: string | null;
  probability?: number | null;
  funnel_code?: string | null;
  drill: Record<string, string>;
};

export type Kpi = {
  key: string;
  label: string;
  value: number | null;
  kind: "money" | "count" | "pct";
  hint: string;
  drill: Record<string, string>;
};

export type DealRow = {
  id: string;
  code: string;
  name: string;
  account_name: string;
  owner_name: string;
  sales_team_name: string;
  sub_stage_name: string;
  funnel_code: string | null;
  value: number;
  probability: number;
  weighted: number;
  expected_close_date: string | null;
  days_in_stage: number;
  stage_color: string | null;
  forecast_category: ForecastCategory | null;
  overdue_days: number | null;
  days_open: number;
  /** Why it needs attention, in display order (backend initiatives.attention_flags). */
  attention_flags: AttentionFlag[];
};

export type AttentionFlag =
  | "no_next_step"
  | "past_close"
  | "stale_stage"
  | "long_open";

/** Derived from the funnel code: Commit = L1, Best case = L2, Pipeline = L3 (backend analytics.forecast_category). */
export type ForecastCategory = "Commit" | "Best case" | "Pipeline";

export type QuarterForecast = {
  key: string;
  label: string;
  start: string;
  end: string;
  is_past: boolean;
  is_current: boolean;
  won: number;
  commit: number;
  best_case: number;
  pipeline: number;
  weighted: number;
  count: number;
  target: number | null;
  drill: Record<string, string>;
};

export type ForecastSummary = QuarterForecast & {
  forecast: number;
  gap: number | null;
  coverage: number | null;
};

export type PipelineDashboard = {
  reporting_currency: string;
  period_label: string;
  period_start: string;
  period_end: string;
  forecast_quarter_label: string;
  /** Which targets make up the quarter targets (backend services/analytics.resolve_target). */
  target_note: string;
  target_basis: TargetBasis;
  kpis: Kpi[];
  hero: ForecastSummary;
  quarters: QuarterForecast[];
  funnel: Bucket[];
  funnel_codes: Bucket[];
  closed: Bucket[];
  by_team: Bucket[];
  ageing: Bucket[];
  no_close_date: Bucket;
  attention: DealRow[];
  attention_count: number;
  list_drill: Record<string, string>;
};

export type PeriodBucket = Bucket & { start: string; end: string; is_past: boolean; is_current: boolean };

/** A team or salesperson: bookings and win / loss in the period against that dimension's own target. */
export type AttainmentRow = {
  key: string;
  label: string;
  sub: string;
  target: number | null;
  booked: number;
  won: number;
  lost: number;
  win_rate: number | null;
  avg_deal: number | null;
};

export type ClosedOutcome = "won" | "lost";

export type ClosedRow = {
  id: string;
  code: string;
  name: string;
  account_name: string;
  owner_name: string;
  sales_team_name: string;
  outcome: ClosedOutcome;
  loss_reason: string | null;
  value: number;
  actual_close_date: string | null;
};

/** How the Sales Target was found: defined for exactly the filters, or rolled up from the level below
 *  (team = members' salesperson targets, geography = its regions, company / people = no filter). */
export type TargetBasis =
  | "exact"
  | "company"
  | "salesperson"
  | "team"
  | "region"
  | "geography"
  | "classification"
  | "people"
  | "none";

export type PerformanceDashboard = {
  reporting_currency: string;
  period_label: string;
  period_start: string;
  period_end: string;
  target_note: string;
  target_basis: TargetBasis;
  elapsed_pct: number;
  days_remaining: number;
  expected_to_date: number | null;
  kpis: Kpi[];
  quarterly: PeriodBucket[];
  previous_fy_label: string | null;
  previous_quarterly: Bucket[];
  previous_to_date: number | null;
  by_salesperson: AttainmentRow[];
  by_team: AttainmentRow[];
  won_lost: Bucket[];
  loss_reasons: Bucket[];
};

export type ReportColumn = {
  key: string;
  label: string;
  kind: "text" | "money" | "count" | "pct" | "date" | "number";
};
export type ReportRow = Record<string, string | number | null> & {
  _link?: string;
  _drill?: Record<string, string>;
};
export type ReportResult = {
  id: string;
  title: string;
  description: string;
  reporting_currency: string;
  period_label: string;
  columns: ReportColumn[];
  rows: ReportRow[];
  kpis: Kpi[];
  truncated: boolean;
};
export type ReportInfo = {
  id: string;
  title: string;
  description: string;
  group: string;
  params: string[];
};

/** Dashboard / report filter keys (backend analytics.dash_filter_params + report params). */
export const DASH_KEYS = [
  "fy_id",
  "quarter",
  "owner_id",
  "sales_team_id",
  "geography_id",
  "region_id",
  "cls",
] as const;

function dashQuery(f: UrlFilter): string {
  const p = toQuery(f);
  for (const k of [...p.keys()]) {
    if (
      ![...DASH_KEYS, "main_status", "state", "classification_id"].includes(k)
    )
      p.delete(k);
  }
  return p.toString();
}

export function usePipelineDashboard(f: UrlFilter) {
  const q = dashQuery(f);
  return useQuery({
    queryKey: ["dashboards", "pipeline", q],
    queryFn: () => api.get<PipelineDashboard>(`/dashboards/pipeline?${q}`),
    placeholderData: keepPreviousData,
  });
}

export type PipelineSort = "value" | "close" | "days";
export type PipelineListParams = {
  sub_stage_id?: string;
  ageing?: string;
  attention?: boolean;
  long_open?: boolean;
  sort: PipelineSort;
  skip: number;
  limit: number;
};

/** The dashboard's opportunity list: same filters as the dashboard, narrowed, sorted and paged server-side. */
export function usePipelineOpportunities(
  f: UrlFilter,
  params: PipelineListParams,
) {
  const p = new URLSearchParams(dashQuery(f));
  if (params.sub_stage_id) p.set("sub_stage_id", params.sub_stage_id);
  if (params.ageing) p.set("ageing", params.ageing);
  if (params.attention) p.set("attention", "true");
  if (params.long_open) p.set("long_open", "true");
  p.set("sort", params.sort);
  p.set("skip", String(params.skip));
  p.set("limit", String(params.limit));
  const q = p.toString();
  return useQuery({
    queryKey: ["dashboards", "pipeline", "opportunities", q],
    queryFn: () =>
      api.get<Page<DealRow>>(`/dashboards/pipeline/opportunities?${q}`),
    placeholderData: keepPreviousData,
  });
}

export function usePerformanceDashboard(f: UrlFilter) {
  const q = dashQuery(f);
  return useQuery({
    queryKey: ["dashboards", "performance", q],
    queryFn: () =>
      api.get<PerformanceDashboard>(`/dashboards/performance?${q}`),
    placeholderData: keepPreviousData,
  });
}

/** The closed records behind Sales Performance: same filters, narrowed by outcome / loss reason, paged server-side. */
export function usePerformanceClosed(f: UrlFilter, params: { outcome?: ClosedOutcome; loss_reason_id?: string; skip: number; limit: number }) {
  const p = new URLSearchParams(dashQuery(f));
  if (params.outcome) p.set("outcome", params.outcome);
  if (params.loss_reason_id) p.set("loss_reason_id", params.loss_reason_id);
  p.set("skip", String(params.skip));
  p.set("limit", String(params.limit));
  const q = p.toString();
  return useQuery({
    queryKey: ["dashboards", "performance", "closed", q],
    queryFn: () => api.get<Page<ClosedRow>>(`/dashboards/performance/closed?${q}`),
    placeholderData: keepPreviousData,
  });
}

export function useReportCatalogue() {
  return useQuery({
    queryKey: ["reports", "catalogue"],
    queryFn: () => api.get<ReportInfo[]>("/reports"),
    staleTime: Infinity,
  });
}

export function useReport(id: string, f: UrlFilter) {
  const q = dashQuery(f);
  return useQuery({
    queryKey: ["reports", id, q],
    queryFn: () => api.get<ReportResult>(`/reports/${id}?${q}`),
    placeholderData: keepPreviousData,
  });
}

export type ExportFormat = "xlsx" | "csv";
export const exportReport = (id: string, f: UrlFilter, format: ExportFormat = "xlsx") =>
  downloadFile(`/reports/${id}/export?${dashQuery(f)}&format=${format}`, `${id}.${format}`);

/** One band of the Sales Initiative funnel; "reached" comes from stage history (furthest stage). */
export type FunnelBand = {
  key: "prospect" | "lead" | "l3" | "l2" | "l1" | "won";
  label: string;
  reached: number;
  conversion: number | null;
  now_count: number;
  now_value_usd: number;
  avg_days_in_stage: number | null;
  drill: Record<string, string>;
};
export type InitiativeFunnel = {
  bands: FunnelBand[];
  won_count: number;
  won_value_usd: number;
  lost_count: number;
  lost_value_usd: number;
  win_rate: number | null;
  discontinued_count: number;
  open_count: number;
  open_value_usd: number;
  open_weighted_usd: number;
  avg_days_in_stage: number | null;
  attention_count: number;
};

/** The list's Funnel view (GET /dashboards/initiative-funnel): the list's filters, stage / state ignored. */
export function useInitiativeFunnel(f: UrlFilter) {
  const q = toQuery(f, ["view", "open", "tab", "sort", "group"]).toString();
  return useQuery({
    queryKey: ["dashboards", "initiative-funnel", q],
    queryFn: () => api.get<InitiativeFunnel>(`/dashboards/initiative-funnel?${q}`),
    placeholderData: keepPreviousData,
  });
}
