import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { toQuery, type UrlFilter } from "@/hooks/use-url-filter";
import { downloadFile } from "@/lib/download";
import { api, type Page } from "./client";
import { fetchAll } from "./paging";

// Mirrors backend/app/schemas/analytics.py. All money is USD. Every bucket carries
// `drill`: the Opportunity list query showing the records behind it.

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
  /** Won buckets: the L0-X part of value (L0 = value - value_l0x). */
  value_l0x?: number;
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
  legacy_code: string | null;
  name: string;
  account_name: string;
  owner_name: string;
  manager_name: string; // the owner's reporting manager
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
  /** Why it needs attention, in display order (backend opportunities.attention_flags). */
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
  /** L0 + L0-X booked in the quarter; won_l0x is its L0-X part. */
  won: number;
  won_l0x: number;
  commit: number;
  best_case: number;
  pipeline: number;
  weighted: number;
  count: number;
  target: number | null;
  drill: Record<string, string>;
};

export type ForecastSummary = QuarterForecast & {
  /** The selected quarter, else the whole financial year (label = the FY label). */
  span: "quarter" | "year";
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
  /** What Pipeline now and the deals table cover: "closing in Q3 FY 2026-27", "with any close date", ... */
  close_label: string;
  /** Which targets make up the quarter targets (backend services/analytics.resolve_target). */
  target_note: string;
  target_basis: TargetBasis;
  /** Header KPIs, above the filter row: every open opportunity in the user's scope, no filter applied. */
  kpis: Kpi[];
  /** The same totals below the filter row, under the filters (Pipeline now, the deals table). */
  in_view: { count: number; value: number; weighted: number; over90: number; over90_drill: Record<string, string> };
  hero: ForecastSummary;
  quarters: QuarterForecast[];
  funnel: Bucket[];
  funnel_codes: Bucket[];
  closed: Bucket[];
  /** By sales owner, largest first; every owner, ignoring the owner filter, so an owner can be picked. */
  by_owner: Bucket[];
  /** Pipeline mix: key = forecast category, funnel_code = L1 / L2 / L3. */
  by_category: Bucket[];
  /** By the opportunity's geography, largest first; key "" = no geography. */
  by_geography: Bucket[];
  ageing: Bucket[];
  /** Open records expected to close outside the selected financial year. */
  outside_fy: Bucket | null;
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
  booked_l0x: number;
  won: number;
  lost: number;
  win_rate: number | null;
  avg_deal: number | null;
};

export type ClosedOutcome = "won" | "lost";

export type ClosedRow = {
  id: string;
  code: string;
  legacy_code: string | null;
  name: string;
  account_name: string;
  owner_name: string;
  manager_name: string; // the owner's reporting manager
  outcome: ClosedOutcome;
  loss_reason: string | null;
  value: number;
  /** Won rows: L0 or L0-X as booked in the period. */
  funnel_code: string | null;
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
  /** The L0-X part of the booked KPI. */
  booked_l0x: number;
  elapsed_pct: number;
  days_remaining: number;
  expected_to_date: number | null;
  kpis: Kpi[];
  quarterly: PeriodBucket[];
  previous_fy_label: string | null;
  previous_quarterly: Bucket[];
  previous_to_date: number | null;
  by_salesperson: AttainmentRow[];
  by_manager: AttainmentRow[]; // one row per reporting branch under the viewer (or the filtered manager)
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
  "manager_id", // owned by this user or anyone reporting to them
  "geography_id",
  "region_id",
  "cls",
  "close", // Pipeline only: older | none | all instead of the year / quarter
  "measure", // fixed by the page: Sales Analysis or Revenue Analysis
] as const;

/** What a dashboard counts (backend Measure, decision 2026-12-11): the whole opportunity value at its close dates
 *  (sales) or the revenue rows at their revenue dates (revenue). Also a Sales Target's type. */
export type Measure = "sales" | "revenue";

export const MEASURE_LABELS: Record<Measure, string> = { sales: "Sales", revenue: "Revenue" };

/** Pipeline Fiscal year list's choices beyond a year (backend CloseScope), as on the Opportunities list. */
export type CloseScope = "older" | "none" | "all";

/** URL key of the Pipeline page's forecast-category filter (comma-joined); sent as repeated `category=`. */
export const CATEGORY_KEY = "cat";

function dashQuery(f: UrlFilter): string {
  const p = toQuery(f);
  for (const k of [...p.keys()]) {
    if (
      ![...DASH_KEYS, "lead_status", "state", "classification_id"].includes(k)
    )
      p.delete(k);
  }
  for (const c of (f[CATEGORY_KEY] ?? "").split(",").filter(Boolean))
    p.append("category", c);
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

export type PipelineSort = "value" | "close" | "days" | "name" | "weighted";
export type PipelineListParams = {
  sub_stage_id?: string;
  funnel_code?: string;
  ageing?: string;
  attention?: boolean;
  long_open?: boolean;
  sort: PipelineSort;
  skip: number;
  limit: number;
};

function pipelineParams(f: UrlFilter, params: Omit<PipelineListParams, "skip" | "limit">): URLSearchParams {
  const p = new URLSearchParams(dashQuery(f));
  if (params.sub_stage_id) p.set("sub_stage_id", params.sub_stage_id);
  if (params.funnel_code) p.set("funnel_code", params.funnel_code);
  if (params.ageing) p.set("ageing", params.ageing);
  if (params.attention) p.set("attention", "true");
  if (params.long_open) p.set("long_open", "true");
  p.set("sort", params.sort);
  return p;
}

export const fetchAllPipelineOpportunities = (f: UrlFilter, params: Omit<PipelineListParams, "skip" | "limit">) =>
  fetchAll<DealRow>("/dashboards/pipeline/opportunities", pipelineParams(f, params));

/** The dashboard's opportunity list: same filters as the dashboard, narrowed, sorted and paged server-side. */
export function usePipelineOpportunities(
  f: UrlFilter,
  params: PipelineListParams,
  enabled = true,
) {
  const p = pipelineParams(f, params);
  p.set("skip", String(params.skip));
  p.set("limit", String(params.limit));
  const q = p.toString();
  return useQuery({
    queryKey: ["dashboards", "pipeline", "opportunities", q],
    queryFn: () =>
      api.get<Page<DealRow>>(`/dashboards/pipeline/opportunities?${q}`),
    placeholderData: keepPreviousData,
    enabled,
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
export type ClosedSort = "closed" | "name" | "value";

type ClosedParams = { outcome?: ClosedOutcome; loss_reason_id?: string; sort?: ClosedSort };

function closedParams(f: UrlFilter, params: ClosedParams): URLSearchParams {
  const p = new URLSearchParams(dashQuery(f));
  if (params.outcome) p.set("outcome", params.outcome);
  if (params.loss_reason_id) p.set("loss_reason_id", params.loss_reason_id);
  if (params.sort && params.sort !== "closed") p.set("sort", params.sort);
  return p;
}

export const fetchAllPerformanceClosed = (f: UrlFilter, params: ClosedParams) =>
  fetchAll<ClosedRow>("/dashboards/performance/closed", closedParams(f, params));

export function usePerformanceClosed(
  f: UrlFilter,
  params: ClosedParams & { skip: number; limit: number },
  enabled = true,
) {
  const p = closedParams(f, params);
  p.set("skip", String(params.skip));
  p.set("limit", String(params.limit));
  const q = p.toString();
  return useQuery({
    queryKey: ["dashboards", "performance", "closed", q],
    queryFn: () => api.get<Page<ClosedRow>>(`/dashboards/performance/closed?${q}`),
    placeholderData: keepPreviousData,
    enabled,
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

/** One band of a funnel; "reached" comes from stage history (furthest stage). Opportunity bands are l3 / l2 / l1 /
 *  won; lead bands are one per Lead sub-stage (its id) and "converted". */
export type FunnelBand = {
  key: string;
  label: string;
  reached: number;
  conversion: number | null;
  now_count: number;
  now_value_usd: number;
  avg_days_in_stage: number | null;
  drill: Record<string, string>;
};
export type OpportunityFunnel = {
  bands: FunnelBand[];
  won_count: number;
  won_value_usd: number;
  lost_count: number;
  lost_value_usd: number;
  win_rate: number | null;
  on_hold_count: number;
  open_count: number;
  open_value_usd: number;
  open_weighted_usd: number;
  avg_days_in_stage: number | null;
  attention_count: number;
};

/** The list's Funnel view (GET /dashboards/opportunity-funnel): the list's filters, stage / state ignored. */
export function useOpportunityFunnel(f: UrlFilter) {
  const q = toQuery(f, ["view", "open", "tab", "sort", "group"]).toString();
  return useQuery({
    queryKey: ["dashboards", "opportunity-funnel", q],
    queryFn: () => api.get<OpportunityFunnel>(`/dashboards/opportunity-funnel?${q}`),
    placeholderData: keepPreviousData,
  });
}

export type LeadFunnel = {
  bands: FunnelBand[];
  converted_count: number;
  disqualified_count: number;
  /** converted / (converted + disqualified), by count. */
  conversion_rate: number | null;
  open_count: number;
  /** Indicative value of open leads (never pipeline). */
  open_value_usd: number;
  avg_days_in_stage: number | null;
  attention_count: number;
};

/** The Leads list's Funnel view (GET /dashboards/lead-funnel): one band per Lead sub-stage, then Converted. */
export function useLeadFunnel(f: UrlFilter) {
  const q = toQuery(f, ["view", "open", "tab", "sort", "group"]).toString();
  return useQuery({
    queryKey: ["dashboards", "lead-funnel", q],
    queryFn: () => api.get<LeadFunnel>(`/dashboards/lead-funnel?${q}`),
    placeholderData: keepPreviousData,
  });
}


// --- Funnel & Performance Matrix (dashboard, 2026-12-02) ---------------------------------------------------------
export type MatrixOutcome = "funnel" | "won" | "lost" | "hold";
export type MatrixGrain = "year" | "quarter" | "month" | "all";
export type MatrixTeam = "me" | "team" | "all";
export type MatrixCell = { count: number; value: number };
export type MatrixRow = {
  kind: "row" | "subtotal" | "grand";
  owner_id: string | null;
  owner: string;
  bucket: string;
  cells: Record<string, MatrixCell>;
  total: MatrixCell;
};
export type FunnelMatrix = {
  outcome: MatrixOutcome;
  grain: MatrixGrain;
  all_years: boolean;
  team: MatrixTeam;
  by_person: boolean;
  fy_label: string;
  reporting_currency: string;
  periods: { key: string; label: string }[];
  pivot: MatrixRow[];
  detail_columns: ReportColumn[];
  detail: ReportRow[];
  deal_count: number;
  truncated: boolean;
};

/** The matrix's own controls (URL keys) on top of the common dashboard filters. */
export const MATRIX_KEYS = ["outcome", "period_by", "all_years", "team"] as const;

function matrixQuery(f: UrlFilter): string {
  const p = new URLSearchParams(dashQuery(f));
  for (const k of MATRIX_KEYS) if (f[k]) p.set(k, f[k]);
  return p.toString();
}

export function useFunnelMatrix(f: UrlFilter) {
  const q = matrixQuery(f);
  return useQuery({
    queryKey: ["dashboards", "funnel-matrix", q],
    queryFn: () => api.get<FunnelMatrix>(`/dashboards/funnel-matrix?${q}`),
    placeholderData: keepPreviousData,
  });
}

/** Excel (Summary + Detail sheets) or CSV (detail only) of exactly what the screen shows. */
export const exportFunnelMatrix = (f: UrlFilter, format: ExportFormat = "xlsx") =>
  downloadFile(`/dashboards/funnel-matrix/export?${matrixQuery(f)}&format=${format}`, `funnel-performance-matrix.${format}`);
