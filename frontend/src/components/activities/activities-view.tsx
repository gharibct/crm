"use client";

import { DateField } from "@/components/forms/date-field";
import { FilterToolbar, MoreFilterField, SearchFilter, SegmentFilter, SelectFilter } from "@/components/forms/filter-toolbar";
import { ResourcePicker } from "@/components/forms/resource-picker";
import { LoadingState, ScreenState } from "@/components/shared/page-shell";
import { DashboardHeader } from "@/components/shared/page-header";
import { NativeSelect } from "@/components/ui/native-select";
import { useUrlFilter } from "@/hooks/use-url-filter";
import { lookupsOf, useConfig } from "@/lib/api/config";
import { ACTIVITY_PERIOD_LABELS, ACTIVITY_WHO_LABELS, type ActivityPeriod, type ActivityWho } from "@/lib/api/engagement";
import { cn } from "@/lib/utils";
import { type SessionUser, useSession } from "@/stores/session";
import { ActivityFeed } from "./activity-feed";
import { ActivityQuickComposer } from "./activity-quick-composer";
import { ActivitySummaryTiles } from "./activity-summary-tiles";

// Activities page (UX blue-glass redesign, activities.html; review A6-A9): the filter row (search, Mine / My team /
// Everyone, purpose, period with a custom range, More filters: owner and context), the "Log what happened"
// composer, four server-calculated tiles, and the timeline card with type tabs. Every filter is in the URL and
// applied on the server.

const WHO: ActivityWho[] = ["mine", "team", "all"];
const PERIODS: ActivityPeriod[] = ["last_60", "this_week", "this_month", "this_quarter", "all", "custom"];
const DEFAULT_PERIOD: ActivityPeriod = "last_60";
// Filters cleared by Reset; `who` is a view choice and is kept.
const FILTER_KEYS = ["search", "type_id", "purpose_id", "owner_id", "context_type", "date_from", "date_to"] as const;

/** Leadership sees everything, managers their teams, everyone else their own work. */
function defaultWho(user: SessionUser): ActivityWho {
  if (user.whole_org) return "all";
  return user.has_reportees ? "team" : "mine";
}

export function ActivitiesView() {
  const user = useSession((s) => s.user);
  if (!user) return <ScreenState><LoadingState /></ScreenState>;
  return <ActivitiesScreen defaultWho={defaultWho(user)} />;
}

function ActivitiesScreen({ defaultWho: initialWho }: { defaultWho: ActivityWho }) {
  const cfg = useConfig().data;
  const { filter, setFilter, patch } = useUrlFilter({ who: initialWho, period: DEFAULT_PERIOD });
  const who = (WHO.includes(filter.who as ActivityWho) ? filter.who : initialWho) as ActivityWho;
  const period = filter.period as ActivityPeriod;
  const active = period !== DEFAULT_PERIOD || FILTER_KEYS.some((k) => !!filter[k]);
  const reset = () => setFilter({ who });
  const moreCount = [filter.owner_id, filter.context_type].filter(Boolean).length;

  return (
    <main className="min-w-0 flex-1 px-4 pb-10 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-[1400px]">
        <DashboardHeader eyebrow="Activities" meta="Every call, meeting, visit and email with customers, newest first." />

        <FilterToolbar
          active={active}
          onReset={reset}
          moreCount={moreCount}
          more={
            <>
              <MoreFilterField label="Owner">
                <ResourcePicker className="h-10 text-sm" value={filter.owner_id || null} onChange={(id) => patch({ owner_id: id ?? "" })} placeholder="Owner: All" />
              </MoreFilterField>
              <MoreFilterField label="Context" htmlFor="act-context">
                <NativeSelect id="act-context" className="h-10 text-sm" value={filter.context_type ?? ""} onChange={(e) => patch({ context_type: e.target.value })}>
                  <option value="">Context: All</option>
                  <option value="account">Account-level only</option>
                  <option value="opportunity">Sales opportunity only</option>
                </NativeSelect>
              </MoreFilterField>
            </>
          }
        >
          <SearchFilter aria-label="Search" placeholder="Search subject or number" value={filter.search ?? ""} onChange={(e) => patch({ search: e.target.value })} />
          <SegmentFilter<ActivityWho>
            label="Whose activities"
            value={who}
            onChange={(w) => patch({ who: w })}
            options={WHO.map((w) => ({ value: w, label: ACTIVITY_WHO_LABELS[w] }))}
          />
          <SelectFilter width="lg" aria-label="Purpose" value={filter.purpose_id ?? ""} onChange={(e) => patch({ purpose_id: e.target.value })}>
            <option value="">Purpose: All</option>
            {lookupsOf(cfg, "ACTIVITY_PURPOSE", true).map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </SelectFilter>
          <SelectFilter
            aria-label="Period"
            value={period}
            // A named period replaces any custom dates, so a stale range never lingers in the URL.
            onChange={(e) => patch(e.target.value === "custom" ? { period: "custom" } : { period: e.target.value, date_from: "", date_to: "" })}
          >
            {PERIODS.map((p) => (
              <option key={p} value={p}>
                Period: {ACTIVITY_PERIOD_LABELS[p]}
              </option>
            ))}
          </SelectFilter>
          {period === "custom" ? (
            <>
              <DateField
                aria-label="From"
                className={cn("h-10 w-40 rounded-pill text-sm shadow-card", filter.date_from ? "border-forecast-commit" : "border-surface bg-glass")}
                value={filter.date_from ?? ""}
                max={filter.date_to || undefined}
                onChange={(e) => patch({ date_from: e.target.value })}
              />
              <DateField
                aria-label="To"
                className={cn("h-10 w-40 rounded-pill text-sm shadow-card", filter.date_to ? "border-forecast-commit" : "border-surface bg-glass")}
                value={filter.date_to ?? ""}
                min={filter.date_from || undefined}
                onChange={(e) => patch({ date_to: e.target.value })}
              />
            </>
          ) : null}
        </FilterToolbar>

        <div className="flex flex-col gap-4">
          <ActivityQuickComposer />
          <ActivitySummaryTiles who={who} />
          <ActivityFeed
            filter={{ ...filter, who }}
            onType={(id) => patch({ type_id: id })}
            emptyAction={
              period !== "all" ? (
                <button type="button" className="font-medium text-link hover:underline" onClick={() => patch({ period: "all", date_from: "", date_to: "" })}>
                  Show any time
                </button>
              ) : null
            }
          />
        </div>
      </div>
    </main>
  );
}
