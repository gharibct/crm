import type { UrlFilter } from "@/hooks/use-url-filter";
import type { ClosedOutcome } from "@/lib/api/analytics";

/** What a mark on Sales performance opened in the drill-down panel. It never changes the page filters. */
export type PerfDrill = {
  id: string; // "<type>:<value>", marks the selected mark
  kind: string; // panel eyebrow, e.g. "Win and loss"
  title: string;
  /** Filter overrides for the panel's list (quarter, team, owner). */
  filter?: UrlFilter;
  outcome?: ClosedOutcome;
  lossReasonId?: string;
  /** Booked / Target / Attainment under the panel header (quarter, team, salesperson). */
  kpis?: [string, string][];
  /** Opportunity list query showing the same records. */
  href: Record<string, string>;
};
