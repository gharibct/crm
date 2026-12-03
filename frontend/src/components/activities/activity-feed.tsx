"use client";

import * as React from "react";
import Link from "next/link";
import { Eye, Pencil } from "lucide-react";

import { ButtonSpinner } from "@/components/forms/form-primitives";
import { Empty, PillTabs } from "@/components/shared/glass-kit";
import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import type { UrlFilter } from "@/hooks/use-url-filter";
import { lookupLabel, useConfig } from "@/lib/api/config";
import { recordHref, useActivityFeed, useActivityTypeCounts, type Activity } from "@/lib/api/engagement";
import { formatDayMon, formatTime } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import { useSession } from "@/stores/session";
import { ActivityFormDrawer } from "./activity-form-drawer";
import { activityTitle, activityTypeStyle } from "./activity-type-style";

// The Activities page timeline (UX blue-glass redesign, activities.html `.feed`; review A6). One card: type pill
// tabs with server counts, then period blocks (Upcoming, This week, Last week, by month; Monday-based weeks, the
// viewer's local time) with a heading and count, a date column, a type-coloured dot on a line that runs dot to dot,
// and one entry card per activity. Rows have no delete: it lives in the drawer, behind a confirmation. Paging stays
// on the server: "Show older" fetches the next page.

const PAGE = 50;
const DAY = 86_400_000;

function startOfWeek(now: number): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime() - ((d.getDay() + 6) % 7) * DAY;
}

function groupOf(iso: string, now: number, weekStart: number): string {
  const d = new Date(iso);
  const t = d.getTime();
  if (t > now) return "Upcoming";
  if (t >= weekStart) return "This week";
  if (t >= weekStart - 7 * DAY) return "Last week";
  return d.toLocaleDateString("en-GB", { month: "long", year: "numeric" });
}

export function ActivityFeed({
  filter,
  onType,
  emptyAction,
}: {
  filter: UrlFilter;
  onType: (typeId: string) => void;
  emptyAction?: React.ReactNode;
}) {
  const cfg = useConfig().data;
  const feed = useActivityFeed(filter, PAGE);
  const counts = useActivityTypeCounts(filter).data ?? [];
  const me = useSession((s) => s.user?.id);
  const [editing, setEditing] = React.useState<Activity | null>(null);
  const typeTotal = counts.reduce((sum, c) => sum + c.count, 0);
  const tabs = [
    { key: "", label: "All", count: typeTotal },
    ...[...counts].sort((a, b) => b.count - a.count).map((c) => ({ key: c.type_id, label: lookupLabel(cfg, c.type_id) || "Other", count: c.count })),
  ];

  const pages = feed.data?.pages ?? [];
  const items = pages.flatMap((p) => p.items);
  const total = pages.at(-1)?.total ?? 0;
  // Group boundaries move with the data, not the clock, so rendering stays pure.
  const now = feed.dataUpdatedAt;
  const weekStart = startOfWeek(now);
  const blocks: [string, Activity[]][] = [];
  for (const a of items) {
    const k = groupOf(a.activity_at, now, weekStart);
    if (!blocks.length || blocks[blocks.length - 1][0] !== k) blocks.push([k, []]);
    blocks[blocks.length - 1][1].push(a);
  }
  const more = Math.min(PAGE, total - items.length);

  return (
    <section aria-label="Activity timeline" className="rounded-card border border-glass-line bg-glass-card p-5 shadow-card backdrop-blur-[var(--blur-card)] sm:p-6">
      <PillTabs label="Filter by type" value={filter.type_id ?? ""} onChange={onType} tabs={tabs} />
      {feed.isLoading ? (
        <LoadingState />
      ) : feed.isError ? (
        <div className="pt-4">
          <QueryErrorState error={feed.error} onRetry={() => feed.refetch()} />
        </div>
      ) : !items.length ? (
        <Empty title="No activities here">
          Nothing matches these filters.
          {emptyAction ? (
            <>
              <br />
              {emptyAction}
            </>
          ) : null}
        </Empty>
      ) : (
        <>
          {blocks.map(([heading, block], bi) => (
            <section key={heading} aria-label={heading} className={cn(bi === 0 ? "pt-4" : "mt-7")}>
              <h3 className={cn("mb-3.5 flex items-baseline gap-2 text-lg font-semibold", heading === "Upcoming" ? "text-warning" : "text-ink")}>
                {heading}
                <small className="text-xs font-medium text-ink-muted tabular-nums">{block.length}</small>
              </h3>
              <ol>
                {block.map((a, i) => (
                  <FeedRow key={a.id} activity={a} last={i === block.length - 1} mine={a.owner_id === me} onOpen={() => setEditing(a)} />
                ))}
              </ol>
            </section>
          ))}
          <div className="flex flex-col items-center gap-1 pt-5">
            {feed.hasNextPage ? (
              <Button type="button" variant="outline" disabled={feed.isFetchingNextPage} onClick={() => feed.fetchNextPage()}>
                {feed.isFetchingNextPage ? <ButtonSpinner /> : null}
                Show older · {more} more
              </Button>
            ) : null}
            <span className="text-xs text-ink-muted tabular-nums">
              Showing {items.length} of {total}
            </span>
          </div>
        </>
      )}
      <ActivityFormDrawer open={!!editing} activity={editing} onClose={() => setEditing(null)} />
    </section>
  );
}

function FeedRow({ activity: a, last, mine, onOpen }: { activity: Activity; last: boolean; mine: boolean; onOpen: () => void }) {
  const { Icon, tile } = activityTypeStyle(a.type_label);
  const title = activityTitle(a.type_label, a.contacts.map((c) => c.name), a.account_name);
  // record_label is "<code> · name"; the link shows the name, the code is in the tooltip.
  const opportunityName = a.record_label.split(" · ").slice(1).join(" · ") || a.record_label;
  const weekday = new Date(a.activity_at).toLocaleDateString("en-GB", { weekday: "short" });
  const tasks = a.task_count;

  return (
    <li className={cn("grid grid-cols-1 gap-1.5 md:grid-cols-[96px_28px_minmax(0,1fr)] md:gap-3.5", !last && "pb-3.5")}>
      <div className="flex items-baseline gap-1.5 text-xs leading-[1.4] whitespace-nowrap text-ink-muted md:block md:pt-3">
        <b className="text-sm font-medium text-ink md:block">
          {formatDayMon(a.activity_at)} <span className="font-normal text-ink-muted">{weekday}</span>
        </b>
        <span>{formatTime(a.activity_at)}</span>
      </div>
      <div aria-hidden className="relative hidden justify-center pt-3 md:flex">
        <span className={cn("relative z-10 grid size-7 place-items-center rounded-full", tile)}>
          <Icon className="size-3.5" />
        </span>
        {/* This dot's centre to the next dot's centre (12px + half dot; 14px row gap). */}
        {!last ? <span className="absolute top-[26px] -bottom-10 w-0.5 rounded-full bg-field-border" /> : null}
      </div>
      <article className="relative min-w-0 rounded-tile border border-line bg-surface px-4 py-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2 md:flex-nowrap">
          <button
            type="button"
            onClick={onOpen}
            title={a.subject}
            className="min-w-0 basis-full truncate pr-11 text-left text-sm font-semibold text-ink hover:underline md:basis-auto md:pr-0"
          >
            {title}
          </button>
          {a.purpose_label ? (
            <span className="inline-flex h-5 flex-none items-center rounded-badge bg-brand-wash px-[7px] text-2xs font-semibold whitespace-nowrap text-ink-body">
              {a.purpose_label}
            </span>
          ) : null}
          <span className="hidden flex-1 md:block" />
          <small className="flex-none text-xs text-ink-muted tabular-nums">{a.code}</small>
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            className="max-md:absolute max-md:top-2 max-md:right-2"
            aria-label={`${a.can_edit ? "Edit" : "Open"} ${a.code}`}
            title={a.can_edit ? "Edit or delete" : "Open (read-only)"}
            onClick={onOpen}
          >
            {a.can_edit ? <Pencil className="size-3.5" /> : <Eye className="size-3.5" />}
          </Button>
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-xs text-ink-muted">
          <Link
            href={`/accounts/${a.account_id}`}
            className="inline-flex h-5 items-center rounded-badge bg-field-disabled-bg px-[7px] font-medium text-ink hover:text-link"
          >
            {a.account_name}
          </Link>
          {recordHref(a) ? (
            <Link href={recordHref(a)!} title={a.record_label} className="font-medium text-link hover:underline">
              {opportunityName}
            </Link>
          ) : null}
          <span>by {mine ? "you" : a.owner_name}</span>
          {tasks ? (
            <Link href={`/tasks?view=all&closed=1&source_activity_id=${a.id}`} className="font-medium text-forecast-commit hover:underline">
              {tasks} follow-up task{tasks > 1 ? "s" : ""}
            </Link>
          ) : null}
        </div>
        {a.notes ? <p className="mt-1.5 line-clamp-4 text-sm whitespace-pre-line text-ink-body">{a.notes}</p> : null}
      </article>
    </li>
  );
}
