import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { toQuery, type UrlFilter } from "@/hooks/use-url-filter";
import { api, type Page } from "./client";
import { savedViewHooks, type Facet, type QuarterKpi, type SummaryRow } from "./analysis";
import { fetchAll } from "./paging";
import type { useFacetSearch } from "./analysis";

// Lead Insights (decision 2026-12-11; backend services/lead_analysis.py): the number of leads by created date. Every
// choice lives in the URL: `group_by` and one comma-joined key per filter group (fy, quarter, month, status,
// lead_type, lead_source, owner). `q`, `sort` and `skip` drive the lead grid only.

/** The groups the summary can be broken down by (the periods are its columns). */
export const BREAKDOWN_GROUPS = ["status", "lead_type", "lead_source", "owner"];

export type LeadSummary = {
  fy_label: string;
  total: number;
  prior_total: number | null;
  prior_label: string | null;
  quarters: QuarterKpi[];
  group_by: string;
  group_label: string;
  quarter_totals: number[];
  rows: SummaryRow[];
  others: number;
  facets: Facet[];
};
export type LeadRecord = {
  id: string;
  code: string;
  name: string;
  account: string;
  owner: string;
  stage: string;
  lead_type: string;
  lead_source: string;
  status: string;
  created: string;
  converted_opportunity_id: string | null;
};

const KEY = ["lead-insights"] as const;

/** Filters as the API takes them (lead-grid keys left out). */
export const leadQuery = (f: UrlFilter) => toQuery(f, ["q", "sort", "skip", "view", "open", "tab"]);

export function useLeadSummary(f: UrlFilter) {
  const qs = leadQuery(f).toString();
  return useQuery({
    queryKey: [...KEY, "summary", qs],
    queryFn: () => api.get<LeadSummary>(`/lead-analysis/summary?${qs}`),
    placeholderData: keepPreviousData,
  });
}

function recordParams(f: UrlFilter) {
  const p = leadQuery(f);
  if (f.q) p.set("search", f.q);
  p.set("sort", f.sort || "-created");
  return p;
}

export function useLeadRecords(f: UrlFilter, skip: number, limit: number) {
  const p = recordParams(f);
  p.set("skip", String(skip));
  p.set("limit", String(limit));
  const qs = p.toString();
  return useQuery({
    queryKey: [...KEY, "records", qs],
    queryFn: () => api.get<Page<LeadRecord>>(`/lead-analysis/records?${qs}`),
    placeholderData: keepPreviousData,
  });
}

export const fetchAllLeadRecords = (f: UrlFilter) => fetchAll<LeadRecord>("/lead-analysis/records", recordParams(f));

/** One long filter list (the salespeople) narrowed by name. */
export const useLeadFacetSearch: typeof useFacetSearch = (f, key, search) => {
  const p = leadQuery(f);
  p.set("key", key);
  p.set("search", search);
  const qs = p.toString();
  return useQuery({
    queryKey: [...KEY, "facet", qs],
    queryFn: () => api.get<Facet>(`/lead-analysis/facet?${qs}`),
    enabled: search.trim().length > 0,
    placeholderData: keepPreviousData,
    meta: { silent: true }, // typeahead: no centre-screen loader
  });
};

export const leadViewHooks = savedViewHooks("/lead-analysis", KEY);
