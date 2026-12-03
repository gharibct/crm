import type { Bucket, ForecastCategory, PipelineDashboard } from "@/lib/api/analytics";
import type { UrlFilter } from "@/hooks/use-url-filter";

// Pipeline & forecast specifics (UX blue-glass redesign, pipeline.html); generic parts live in ../shared/kit.
// Colours come from theme.css only: forecast-won / commit / best / pipeline keep one meaning across the page.

export const CATEGORY_SWATCH: Record<ForecastCategory, string> = {
  Commit: "bg-forecast-commit",
  "Best case": "bg-forecast-best",
  Pipeline: "bg-forecast-pipeline",
};

export const CATEGORY_HINT: Record<ForecastCategory, string> = {
  Commit: "L1 deals: commercial negotiation and contract finalization.",
  "Best case": "L2 deals: proposal preparation and submission.",
  Pipeline: "L3 deals: early-stage opportunities.",
};

export const WON_HINT = "L0 deals: Closed Won and Closed Won – Extension (L0-X), closed in the quarter.";

export const AGE_SHORT: Record<string, string> = {
  "0-30": "0–30d",
  "31-60": "31–60d",
  "61-90": "61–90d",
  "90+": "90d +",
};

/** What a chart mark opened in the drill-down panel. It never changes the page filters. */
export type Drill = {
  id: string; // "<type>:<value>", marks the selected mark
  kind: string; // panel eyebrow, e.g. "Pipeline mix"
  title: string;
  count: number;
  value: number | null; // null when the backend only reports a count (open over 90 days)
  weighted: number | null;
  /** Filter overrides for the panel's list (team, geography, quarter). */
  filter?: UrlFilter;
  /** A header KPI's drill: above the filter row, so the page filters don't apply (every open deal). */
  unfiltered?: boolean;
  /** Extra list params (funnel code, ageing, long_open). */
  params?: { funnel_code?: string; ageing?: string; long_open?: boolean };
  /** Opportunity list query showing the same records. */
  href: Record<string, string>;
  extra?: "stages" | "quarter";
  quarter?: number;
};

export function drillOf(type: string, b: Bucket, kind: string, title: string, rest: Partial<Drill> = {}): Drill {
  return { id: `${type}:${b.key}`, kind, title, count: b.count, value: b.value, weighted: b.weighted, href: b.drill, ...rest };
}

export type PipelineData = PipelineDashboard;

export { CATEGORY_CODE, Card, CodePill, Def, Empty, SoWhat, Swatch, ZoneHead, pct, plural } from "@/components/shared/glass-kit";
