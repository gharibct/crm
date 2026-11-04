import type { UrlFilter } from "@/hooks/use-url-filter";
import { MAIN_STATUSES, lookupLabel, periodOptions, stagesOf, type ConfigBundle, type SubStage } from "@/lib/api/config";
import { AGEING_LABELS, STATES, type LifecycleCard } from "@/lib/api/initiatives";
import { classificationValueName, type SalesStructure } from "@/lib/api/sales-structure";

// The Sales Initiative list's lifecycle cards and filter chips (decision 2026-11-03,
// redesign). Cards are shortcuts over the `state` / `main_status` filters; counts come
// from GET /initiatives/summary, which uses the same card definitions
// (services/initiatives.LIFECYCLE_CARDS).

export const LIFECYCLE: { key: LifecycleCard; label: string; state: string; status: string; dot: string }[] = [
  { key: "open", label: "All open", state: "open", status: "", dot: "bg-brand" },
  { key: "prospect", label: "Prospects", state: "open", status: "Prospect", dot: "bg-group-prospect" },
  { key: "lead", label: "Leads", state: "open", status: "Lead", dot: "bg-group-lead" },
  { key: "opportunity", label: "Open opportunities", state: "open", status: "Opportunity", dot: "bg-group-opportunity" },
  { key: "won", label: "Closed won", state: "won", status: "", dot: "bg-success-strong" },
  { key: "lost", label: "Closed lost", state: "lost", status: "", dot: "bg-lost-strong" },
  // "any" in the URL = no state filter (an absent state means the default card).
  { key: "all", label: "All", state: "any", status: "", dot: "bg-field-border" },
];

// UI-only keys that never narrow the list.
const UI_KEYS = new Set(["view", "sort", "group"]);

/** True when the URL carries any real filter (e.g. a dashboard drill-down link). */
export const hasFilters = (f: UrlFilter) => Object.entries(f).some(([k, v]) => v && !UI_KEYS.has(k));

/** URL filter -> API filter. A visit without filters opens on "All open" (the handoff's
 *  default); a drill-down link without a state keeps every state. */
export function apiFilter(f: UrlFilter, defaultState: "open" | "any"): UrlFilter {
  const state = f.state ?? defaultState;
  const out: UrlFilter = { ...f, state: state === "any" ? "" : state };
  delete out.view;
  delete out.group;
  return out;
}

export function activeCard(api: UrlFilter): LifecycleCard | null {
  return LIFECYCLE.find((c) => (c.state === "any" ? "" : c.state) === (api.state ?? "") && c.status === (api.main_status ?? ""))?.key ?? null;
}

/** Every sub-stage in journey order (each Main Status's open stages, then Closed Won):
 *  the cells of the list's 13-step progress bar. */
export function journeyStages(cfg: ConfigBundle | undefined): SubStage[] {
  const open = MAIN_STATUSES.flatMap((m) => stagesOf(cfg, m, { openOnly: true }).sort((a, b) => a.sort_order - b.sort_order));
  const won = stagesOf(cfg, "Opportunity").filter((s) => s.stage_type === "won").sort((a, b) => a.sort_order - b.sort_order)[0];
  return won ? [...open, won] : open;
}

export type ChipContext = {
  cfg: ConfigBundle | undefined;
  structure: SalesStructure | undefined;
  me?: string;
  userName: (id: string) => string;
};

/** "Field: value" for every active filter, in a stable order, for removable chips. Card
 *  filters (state / main_status matching a card) are shown by the cards, not as chips. */
export function filterChips(f: UrlFilter, api: UrlFilter, ctx: ChipContext): { key: string; label: string }[] {
  const { cfg, structure } = ctx;
  const card = activeCard(api);
  const name = <T extends { id: string; name: string }>(list: T[] | undefined, id: string) => list?.find((x) => x.id === id)?.name ?? "selected";
  const period = (v: string) => periodOptions(cfg).find((o) => o.value === v)?.label.trim() ?? v;
  const lookup = (id: string) => lookupLabel(cfg, id) || "selected";
  const labels: Record<string, (v: string) => string> = {
    search: (v) => `Search: “${v}”`,
    owner_id: (v) => (v === ctx.me ? "My initiatives" : `Owner: ${ctx.userName(v)}`),
    sales_team_id: (v) => `Team: ${name(structure?.teams, v)}`,
    expected_period: (v) => `Close: ${period(v)}`,
    attention: () => "Needs attention",
    sub_stage_id: (v) => `Sub-stage: ${cfg?.sub_stages.find((s) => s.id === v)?.name ?? "selected"}`,
    funnel_code: (v) => `Funnel code: ${v}`,
    state: (v) => `State: ${STATES.find((s) => s.value === v)?.label ?? v}`,
    main_status: (v) => `Main Status: ${v}`,
    geography_id: (v) => `Geography: ${name(structure?.geographies, v)}`,
    region_id: (v) => `Region: ${name(structure?.regions, v)}`,
    lead_type_id: (v) => `Lead type: ${lookup(v)}`,
    lead_source_id: (v) => `Lead source: ${lookup(v)}`,
    business_category_id: (v) => `Business category: ${lookup(v)}`,
    loss_reason_id: (v) => `Loss reason: ${lookup(v)}`,
    account_id: () => (f.account_name ? `Account: ${f.account_name}` : "One account"),
    closed_period: (v) => `Closed: ${period(v)}`,
    ageing: (v) => `In stage ${AGEING_LABELS[v as keyof typeof AGEING_LABELS] ?? v}`,
    no_close_date: () => "No expected close date",
    long_open: () => "Open over 90 days",
  };
  const chips: { key: string; label: string }[] = [];
  for (const [key, label] of Object.entries(labels)) {
    const value = f[key];
    if (!value || value === "any") continue;
    if (card && (key === "state" || key === "main_status")) continue;
    chips.push({ key, label: label(value) });
  }
  for (const pair of (f.cls ?? "").split(",").filter(Boolean)) {
    const [clsId, valueId] = pair.split(":");
    const cls = structure?.classifications.find((c) => c.id === clsId);
    chips.push({ key: `cls:${clsId}`, label: `${cls?.name ?? "Classification"}: ${classificationValueName(structure, valueId)}` });
  }
  return chips;
}

/** Remove one chip's filter (a classification chip removes just that pair). */
export function withoutChip(f: UrlFilter, key: string): UrlFilter {
  if (key.startsWith("cls:")) {
    const clsId = key.slice(4);
    return { ...f, cls: (f.cls ?? "").split(",").filter((p) => p && !p.startsWith(`${clsId}:`)).join(",") };
  }
  const next: UrlFilter = { ...f, [key]: key === "state" ? "any" : "" };
  if (key === "account_id") next.account_name = "";
  if (key === "geography_id") next.region_id = "";
  return next;
}
