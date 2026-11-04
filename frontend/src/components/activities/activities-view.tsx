"use client";

import { FilterToolbar, MoreFilterField, SearchFilter, SelectFilter } from "@/components/forms/filter-toolbar";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { LoadingState, PageShell, ScreenState } from "@/components/shared/page-shell";
import { Input } from "@/components/ui/input";
import { useUrlFilter } from "@/hooks/use-url-filter";
import { OVERSIGHT_ROLES, type RoleCode } from "@/lib/api/auth";
import { lookupLabel, lookupsOf, useConfig } from "@/lib/api/config";
import {
  ACTIVITY_PERIOD_LABELS,
  ACTIVITY_WHO_LABELS,
  useActivityTypeCounts,
  type ActivityPeriod,
  type ActivityWho,
} from "@/lib/api/engagement";
import { cn } from "@/lib/utils";
import { useRole } from "@/stores/session";
import { ActivityFeed } from "./activity-feed";
import { ActivityQuickComposer } from "./activity-quick-composer";
import { ActivitySummaryTiles } from "./activity-summary-tiles";

// Activities page (review A6-A9, design sales-activities-tasks/Main): Mine / My teams /
// Everyone, a quick composer, server-calculated tiles, type chips, purpose and a Period
// dropdown, and the week-grouped timeline. Every filter is in the URL and applied on the server.

const WHO: ActivityWho[] = ["mine", "team", "all"];
const PERIODS: ActivityPeriod[] = ["last_60", "this_week", "this_month", "this_quarter", "all", "custom"];
const DEFAULT_PERIOD: ActivityPeriod = "last_60";
// Filters cleared by Reset; `who` is a view choice and is kept.
const FILTER_KEYS = ["search", "type_id", "purpose_id", "owner_id", "context_type", "date_from", "date_to"] as const;

/** Leadership sees everything, managers their teams, everyone else their own work. */
function defaultWho(role: RoleCode): ActivityWho {
  if (OVERSIGHT_ROLES.includes(role)) return "all";
  return role === "SALES_MANAGER" ? "team" : "mine";
}

export function ActivitiesView() {
  const role = useRole();
  if (!role) return <ScreenState><LoadingState /></ScreenState>;
  return <ActivitiesScreen defaultWho={defaultWho(role)} />;
}

function ActivitiesScreen({ defaultWho: initialWho }: { defaultWho: ActivityWho }) {
  const cfg = useConfig().data;
  const { filter, setFilter, patch } = useUrlFilter({ who: initialWho, period: DEFAULT_PERIOD });
  const who = (WHO.includes(filter.who as ActivityWho) ? filter.who : initialWho) as ActivityWho;
  const period = filter.period as ActivityPeriod;
  const counts = useActivityTypeCounts(filter).data ?? [];
  const typeTotal = counts.reduce((sum, c) => sum + c.count, 0);
  const active = period !== DEFAULT_PERIOD || FILTER_KEYS.some((k) => !!filter[k]);
  const reset = () => setFilter({ who });
  const moreCount = [filter.owner_id, filter.context_type].filter(Boolean).length;

  return (
    <PageShell
      crumbs={[{ label: "Sales" }, { label: "Activities" }]}
      title="Activities"
      subtitle="Every call, meeting, visit and email with customers, newest first."
      actions={
        <div role="group" aria-label="Whose activities" className="flex h-9.5 overflow-hidden rounded-lg border border-field-border">
          {WHO.map((w) => (
            <button
              key={w}
              type="button"
              aria-pressed={who === w}
              onClick={() => patch({ who: w })}
              className={cn("px-3 text-[13px]", who === w ? "bg-brand font-semibold text-white" : "bg-surface font-medium text-ink-body hover:bg-surface-subtle")}
            >
              {ACTIVITY_WHO_LABELS[w]}
            </button>
          ))}
        </div>
      }
    >
      <div className="flex flex-col gap-3.5">
        <ActivityQuickComposer />
        <ActivitySummaryTiles who={who} />

        <div role="group" aria-label="Filter by type" className="flex flex-wrap gap-2">
          <TypeChip on={!filter.type_id} label="All" count={typeTotal} onClick={() => patch({ type_id: "" })} />
          {[...counts]
            .sort((a, b) => b.count - a.count)
            .map((c) => (
              <TypeChip key={c.type_id} on={filter.type_id === c.type_id} label={lookupLabel(cfg, c.type_id) || "Other"} count={c.count} onClick={() => patch({ type_id: c.type_id })} />
            ))}
        </div>

        <FilterToolbar
          className="mb-0"
          active={active}
          onReset={reset}
          moreCount={moreCount}
          more={
            <>
              <MoreFilterField label="Owner">
                <ResourcePicker className="h-9 text-sm" value={filter.owner_id || null} onChange={(id) => patch({ owner_id: id ?? "" })} placeholder="Owner [All]" activeOnly={false} />
              </MoreFilterField>
              <MoreFilterField label="Context" htmlFor="act-context">
                <SelectFilter id="act-context" width="lg" value={filter.context_type ?? ""} onChange={(e) => patch({ context_type: e.target.value })}>
                  <option value="">Context [All]</option>
                  <option value="account">Account-level only</option>
                  <option value="initiative">Sales Initiative only</option>
                </SelectFilter>
              </MoreFilterField>
            </>
          }
        >
          <SearchFilter aria-label="Search" placeholder="Search subject or number…" value={filter.search ?? ""} onChange={(e) => patch({ search: e.target.value })} />
          <SelectFilter width="lg" aria-label="Purpose" value={filter.purpose_id ?? ""} onChange={(e) => patch({ purpose_id: e.target.value })}>
            <option value="">Purpose [All]</option>
            {lookupsOf(cfg, "ACTIVITY_PURPOSE", true).map((l) => (
              <option key={l.id} value={l.id}>{l.label}</option>
            ))}
          </SelectFilter>
          <SelectFilter
            aria-label="Period"
            value={period}
            // A named period replaces any custom dates, so a stale range never lingers in the URL.
            onChange={(e) => patch(e.target.value === "custom" ? { period: "custom" } : { period: e.target.value, date_from: "", date_to: "" })}
          >
            {PERIODS.map((p) => (
              <option key={p} value={p}>{ACTIVITY_PERIOD_LABELS[p]}</option>
            ))}
          </SelectFilter>
          {period === "custom" ? (
            <>
              <label className="flex items-center gap-2 text-sm text-ink-muted">
                From
                <Input type="date" className="h-9 w-40 text-sm" value={filter.date_from ?? ""} max={filter.date_to || undefined} onChange={(e) => patch({ date_from: e.target.value })} />
              </label>
              <label className="flex items-center gap-2 text-sm text-ink-muted">
                To
                <Input type="date" className="h-9 w-40 text-sm" value={filter.date_to ?? ""} min={filter.date_from || undefined} onChange={(e) => patch({ date_to: e.target.value })} />
              </label>
            </>
          ) : null}
        </FilterToolbar>

        <ActivityFeed
          filter={{ ...filter, who }}
          emptyAction={
            period !== "all" ? (
              <button type="button" className="font-semibold text-link hover:underline" onClick={() => patch({ period: "all", date_from: "", date_to: "" })}>
                Show any time
              </button>
            ) : null
          }
        />
      </div>
    </PageShell>
  );
}

function TypeChip({ on, label, count, onClick }: { on: boolean; label: string; count: number; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "h-8.5 rounded-full border px-3 text-[13px] font-semibold",
        on ? "border-brand bg-brand text-white" : "border-line bg-surface text-ink-body hover:border-field-hover-border"
      )}
    >
      {label} <span className="tabular-nums opacity-75">{count}</span>
    </button>
  );
}
