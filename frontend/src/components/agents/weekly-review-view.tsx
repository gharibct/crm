"use client";

import * as React from "react";

import { EmptyState } from "@/components/forms/empty-state";
import { SelectFilter } from "@/components/forms/filter-toolbar";
import { LoadingState, PageShell, Tabs } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { useReviews, type DealReview, type Reviews } from "@/lib/api/agents";
import { ApiError } from "@/lib/api/client";
import { formatDayMonYear } from "@/lib/format-date";
import { useSession } from "@/stores/session";
import { CommentaryCard } from "./commentary-card";
import { DealReviewCard } from "./deal-review-card";

type View = "mine" | "team";
const LATEST = "latest";

/** /weekly-review (docs/AI_AGENTS.md 7.2; designed by dev): my flagged deals with suggestions, and for people with a
 *  team the commentary and the team's flags by owner, read-only. */
export function WeeklyReviewView({ initialView }: { initialView: View }) {
  const hasTeam = !!useSession((s) => s.user)?.has_reportees;
  const [view, setView] = React.useState<View>(initialView);
  const [run, setRun] = React.useState(LATEST);
  const team = hasTeam && view === "team";
  const query = useReviews(run, team);
  const data = query.data;
  return (
    <PageShell
      crumbs={[{ label: "Weekly review" }]}
      title="Weekly review"
      subtitle="Open deals whose story doesn't hold together. Suggestions are written by AI: nothing changes until you save it."
      actions={
        data && data.runs.length > 1 ? (
          <SelectFilter aria-label="Week" width="lg" value={run === LATEST ? data.runs[0].id : run} onChange={(e) => setRun(e.target.value)}>
            {data.runs.map((r) => (
              <option key={r.id} value={r.id}>
                {formatDayMonYear(r.started_at)}
              </option>
            ))}
          </SelectFilter>
        ) : undefined
      }
    >
      {hasTeam ? (
        <Tabs<View>
          tabs={[
            { id: "mine", label: "My deals" },
            { id: "team", label: "My team" },
          ]}
          active={team ? "team" : "mine"}
          onChange={setView}
        />
      ) : null}
      {query.isPending ? (
        <LoadingState />
      ) : query.isError ? (
        query.error instanceof ApiError && query.error.code === "REVIEW_OFF" ? (
          <EmptyState>The weekly review is not available.</EmptyState>
        ) : (
          <QueryErrorState error={query.error} onRetry={() => query.refetch()} />
        )
      ) : !data?.run ? (
        <EmptyState>No review yet. The first one appears after the next weekly run.</EmptyState>
      ) : (
        <div className="space-y-6">
          {team ? <CommentaryCard run={run} /> : null}
          <Flags data={data} team={team} />
        </div>
      )}
    </PageShell>
  );
}

function Flags({ data, team }: { data: Reviews; team: boolean }) {
  if (!data.items.length)
    return <EmptyState>{data.reviewed ? `Nothing to flag: ${data.reviewed} deal${data.reviewed === 1 ? "" : "s"} reviewed.` : "No deals were reviewed that week."}</EmptyState>;
  if (!team) return <Grid items={data.items} readOnly={false} />;
  const owners = new Map<string, DealReview[]>();
  for (const r of data.items) owners.set(r.owner_id, [...(owners.get(r.owner_id) ?? []), r]);
  return (
    <div className="space-y-6">
      {[...owners.entries()]
        .sort((a, b) => a[1][0].owner_name.localeCompare(b[1][0].owner_name))
        .map(([id, items]) => (
          <section key={id} aria-label={items[0].owner_name} className="space-y-3">
            <h2 className="text-lg font-medium text-ink">
              {items[0].owner_name} <span className="text-sm font-normal text-ink-muted">{items.length} flagged</span>
            </h2>
            <Grid items={items} readOnly />
          </section>
        ))}
    </div>
  );
}

const Grid = ({ items, readOnly }: { items: DealReview[]; readOnly: boolean }) => (
  <div className="grid items-start gap-4 xl:grid-cols-2">
    {items.map((r) => (
      <DealReviewCard key={r.id} review={r} readOnly={readOnly} />
    ))}
  </div>
);
