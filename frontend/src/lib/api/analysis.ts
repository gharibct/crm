import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { toQuery, type UrlFilter } from "@/hooks/use-url-filter";
import { api, type Page } from "./client";
import { fetchAll } from "./paging";

// Sales Insights, formerly Analysis Explorer (decision 2026-12-11; backend services/analysis.py). Every choice lives in the URL: `output`,
// `group_by`, one comma-joined key per filter group (fy, quarter, month, outcome, funnel, geography,
// region, owner, manager, account, lead_source, business_category) and classifications as `cls` pairs
// ('<classification>:<value>'). `q`, `sort` and `skip` drive the record grid only.

// Lead Count is not offered here (user decision 2026-12-11): leads get their own Lead Analysis page later.
export type AnalysisOutput = "sales_value" | "sales_count" | "revenue_value" | "weighted_pipeline";

// The names used across the app (user decision 2026-12-11: no new terms): Sales / Revenue as in the Sales Analysis
// and Revenue Analysis menus, Weighted as on the pipeline and the opportunity. Listed in the user's order.
export const OUTPUTS: { value: AnalysisOutput; label: string; hint: string; noun: string }[] = [
  { value: "revenue_value", label: "Revenue", noun: "Revenue", hint: "Revenue rows at their revenue dates." },
  { value: "weighted_pipeline", label: "Weighted Pipeline", noun: "Weighted Pipeline", hint: "Open opportunities: value × probability, at the expected close date." },
  { value: "sales_value", label: "Sales Value", noun: "Sales Value", hint: "The whole opportunity value, at the actual close date (open: the expected close date)." },
  { value: "sales_count", label: "Sales Count", noun: "Sales Count", hint: "Number of opportunities, dated like Sales Value." },
];

export const isCountOutput = (o: AnalysisOutput) => o === "sales_count";

/** `available` false: nothing left under the other filters (or the filter doesn't apply): shown disabled, never hidden. */
/** `active` false: the master record is inactive (only a chosen financial year can be: other groups list no inactive
 *  value; their "inactive" option stands for all of them, user decision 2026-12-11). */
export type FacetValue = { value: string; label: string; total: number; selected: boolean; available: boolean; active: boolean };
/** `code`: the classification's code for cls:* filters (SBU, VERTICAL, ...). */
export type Facet = { key: string; label: string; code: string | null; values: FacetValue[]; more: number; applies: boolean };
export type QuarterKpi = { quarter: number; label: string; total: number; selected: boolean };
export type SummaryRow = {
  value: string;
  label: string;
  total: number;
  share: number | null;
  /** Q1..Q4; a quarter the filters exclude is 0. */
  quarters: number[];
  target: number | null;
  achievement_pct: number | null;
  variance: number | null;
};
export type AnalysisSummary = {
  output: AnalysisOutput;
  is_count: boolean;
  reporting_currency: string;
  fy_label: string;
  total: number;
  deals: number;
  prior_total: number | null;
  prior_label: string | null;
  quarters: QuarterKpi[];
  group_by: string;
  group_label: string;
  quarter_totals: number[];
  rows: SummaryRow[];
  others: number;
  has_targets: boolean;
  facets: Facet[];
};
export type AnalysisRecord = {
  id: string;
  kind: "opportunity";
  code: string;
  name: string;
  account: string;
  owner: string;
  stage: string;
  funnel: string | null;
  outcome: string | null;
  value_usd: number;
  amount: number;
  probability: number | null;
  expected_close: string | null;
  actual_close: string | null;
  created: string;
};
export type SavedView = { id: string; name: string; filters: Record<string, string | string[]>; updated_at: string };

/** Filters as the API takes them (record-grid keys left out). */
export function analysisQuery(f: UrlFilter): URLSearchParams {
  const query = toQuery(f, ["q", "sort", "skip", "view", "open", "tab"]);
  // An old bookmark or saved view may still ask for something the page no longer shows (Lead Count).
  if (!OUTPUTS.some((o) => o.value === query.get("output"))) query.delete("output");
  return query;
}

/** The values chosen for a filter group (`cls:<id>` reads the `cls` pairs). */
export function selectedOf(f: UrlFilter, key: string): string[] {
  if (key.startsWith("cls:")) {
    const clsId = key.slice(4);
    return (f.cls ?? "").split(",").filter((p) => p.startsWith(`${clsId}:`)).map((p) => p.slice(clsId.length + 1));
  }
  return (f[key] ?? "").split(",").filter(Boolean);
}

/** The URL change that sets a group's values (the record grid goes back to page one). */
export function withSelection(f: UrlFilter, key: string, values: string[]): UrlFilter {
  if (key.startsWith("cls:")) {
    const clsId = key.slice(4);
    const others = (f.cls ?? "").split(",").filter((p) => p && !p.startsWith(`${clsId}:`));
    return { cls: [...others, ...values.map((v) => `${clsId}:${v}`)].join(","), skip: "" };
  }
  return { [key]: values.join(","), skip: "" };
}

const KEY = ["analysis"] as const;

export function useAnalysisSummary(f: UrlFilter) {
  const qs = analysisQuery(f).toString();
  return useQuery({
    queryKey: [...KEY, "summary", qs],
    queryFn: () => api.get<AnalysisSummary>(`/analysis/summary?${qs}`),
    placeholderData: keepPreviousData,
  });
}

export function useAnalysisRecords(f: UrlFilter, skip: number, limit: number) {
  const p = analysisQuery(f);
  if (f.q) p.set("search", f.q);
  p.set("sort", f.sort || "-amount");
  p.set("skip", String(skip));
  p.set("limit", String(limit));
  const qs = p.toString();
  return useQuery({
    queryKey: [...KEY, "records", qs],
    queryFn: () => api.get<Page<AnalysisRecord>>(`/analysis/records?${qs}`),
    placeholderData: keepPreviousData,
  });
}

export function fetchAllAnalysisRecords(f: UrlFilter) {
  const p = analysisQuery(f);
  if (f.q) p.set("search", f.q);
  p.set("sort", f.sort || "-amount");
  return fetchAll<AnalysisRecord>("/analysis/records", p);
}

/** One long filter list narrowed by name. */
export function useFacetSearch(f: UrlFilter, key: string, search: string) {
  const p = analysisQuery(f);
  p.set("key", key);
  p.set("search", search);
  const qs = p.toString();
  return useQuery({
    queryKey: [...KEY, "facet", qs],
    queryFn: () => api.get<Facet>(`/analysis/facet?${qs}`),
    enabled: search.trim().length > 0,
    placeholderData: keepPreviousData,
    meta: { silent: true }, // typeahead: no centre-screen loader
  });
}

/** The saved-view hooks of an insights page (Sales Insights: `/analysis`; Lead Insights: `/lead-analysis`): each page
 *  keeps its own views. */
export function savedViewHooks(path: string, root: readonly string[]) {
  const key = [...root, "views"];
  function useViewMutation<V, R>(fn: (v: V) => Promise<R>) {
    const queryClient = useQueryClient();
    return useMutation({ mutationFn: fn, onSuccess: () => queryClient.invalidateQueries({ queryKey: key }) });
  }
  return {
    useList: () => useQuery({ queryKey: key, queryFn: () => api.get<SavedView[]>(`${path}/views`) }),
    useCreate: () => useViewMutation((v: { name: string; filters: Record<string, string> }) => api.post<SavedView>(`${path}/views`, v)),
    useUpdate: () =>
      useViewMutation(({ id, ...v }: { id: string; name?: string; filters?: Record<string, string> }) =>
        api.patch<SavedView>(`${path}/views/${id}`, v),
      ),
    useDelete: () => useViewMutation((id: string) => api.delete(`${path}/views/${id}`)),
  };
}

export type SavedViewHooks = ReturnType<typeof savedViewHooks>;
export const salesViewHooks = savedViewHooks("/analysis", KEY);
