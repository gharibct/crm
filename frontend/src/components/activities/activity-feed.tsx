"use client";

import * as React from "react";
import Link from "next/link";
import { Eye, ListChecks, Pencil } from "lucide-react";

import { EmptyState } from "@/components/forms/empty-state";
import { ButtonSpinner } from "@/components/forms/form-primitives";
import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import type { UrlFilter } from "@/hooks/use-url-filter";
import { useActivityFeed, type Activity } from "@/lib/api/engagement";
import { formatDayMon, formatTime } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import { ActivityFormDrawer } from "./activity-form-drawer";
import { activityTitle, activityTypeStyle } from "./activity-type-style";

// Review A6: the Activities page timeline. Newest first, grouped This week / Last week /
// by month (Monday-based weeks, viewer's local time), type icons, the account, initiative
// and follow-up tasks as links. Rows have no delete: it lives in the drawer, behind a
// confirmation. Paging stays on the server: "Show older" fetches the next page.

const PAGE = 50;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function startOfWeek(now: number): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}

function groupOf(iso: string, weekStart: number): string {
  const d = new Date(iso);
  const t = d.getTime();
  const week = 7 * 24 * 3600 * 1000;
  if (t >= weekStart + week) return "Upcoming";
  if (t >= weekStart) return "This week";
  if (t >= weekStart - week) return "Last week";
  return `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

export function ActivityFeed({ filter, emptyAction }: { filter: UrlFilter; emptyAction?: React.ReactNode }) {
  const feed = useActivityFeed(filter, PAGE);
  const [editing, setEditing] = React.useState<Activity | null>(null);

  if (feed.isLoading) return <LoadingState />;
  if (feed.isError) return <QueryErrorState error={feed.error} onRetry={() => feed.refetch()} />;
  const pages = feed.data?.pages ?? [];
  const items = pages.flatMap((p) => p.items);
  const total = pages.at(-1)?.total ?? 0;
  if (!items.length) {
    return (
      <EmptyState>
        No activities match these filters. {emptyAction}
      </EmptyState>
    );
  }
  // Group boundaries move with the data, not the clock, so rendering stays pure.
  const weekStart = startOfWeek(feed.dataUpdatedAt);
  const now = feed.dataUpdatedAt;
  const more = Math.min(PAGE, total - items.length);

  return (
    <section aria-label="Activity timeline" className="rounded-xl border border-line bg-surface px-4 pt-2 pb-4 sm:px-5">
      <ol>
        {items.map((a, i) => {
          const group = groupOf(a.activity_at, weekStart);
          const header = i === 0 || group !== groupOf(items[i - 1].activity_at, weekStart) ? group : null;
          return (
            <li key={a.id}>
              {header ? (
                <h3 className={cn("pt-3.5 pb-1.5 text-[11px] font-bold tracking-widest uppercase sm:pl-[100px]", group === "Upcoming" ? "text-warning" : "text-ink-muted")}>
                  {header}
                </h3>
              ) : null}
              <FeedRow activity={a} planned={new Date(a.activity_at).getTime() > now} onOpen={() => setEditing(a)} />
            </li>
          );
        })}
      </ol>
      <div className="flex flex-col items-center gap-1 pt-2.5">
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
      <ActivityFormDrawer open={!!editing} activity={editing} onClose={() => setEditing(null)} />
    </section>
  );
}

function FeedRow({ activity: a, planned, onOpen }: { activity: Activity; planned: boolean; onOpen: () => void }) {
  const { Icon, tile } = activityTypeStyle(a.type_label);
  const d = new Date(a.activity_at);
  const title = activityTitle(a.type_label, a.contacts.map((c) => c.name), a.account_name);
  // initiative_label is "SI-… · name"; the chip shows the name, the code is in the tooltip.
  const initiativeName = a.initiative_label.split(" · ").slice(1).join(" · ") || a.initiative_label;
  const tasks = a.task_count;

  return (
    <div className="grid grid-cols-[40px_minmax(0,1fr)] gap-x-3 sm:grid-cols-[64px_18px_40px_minmax(0,1fr)]">
      <div className="hidden pt-3 text-right tabular-nums sm:block">
        <div className="text-[13px] font-semibold text-ink-body">{formatDayMon(a.activity_at)}</div>
        <div className="text-[11px] font-medium text-ink-muted">{WEEKDAYS[d.getDay()]} · {formatTime(a.activity_at)}</div>
      </div>
      <div aria-hidden className="relative hidden sm:block">
        <div className="absolute top-0 bottom-0 left-2 w-0.5 bg-line" />
        <div className="absolute top-4 left-[3px] size-3 rounded-full border-2 border-field-border bg-surface" />
      </div>
      <div className="pt-2">
        <span className={cn("flex size-9 items-center justify-center rounded-[10px]", tile)} aria-hidden>
          <Icon className="size-[18px]" />
        </span>
      </div>
      <div className="min-w-0 pt-1 pb-2">
        <article className="flex flex-col gap-1 rounded-[10px] border border-line px-3 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={onOpen} className="text-left font-bold text-ink hover:underline" title={a.subject}>
              {title}
            </button>
            {a.purpose_label ? <span className="rounded-md bg-surface-subtle px-2 py-px text-[11px] font-semibold text-ink-body">{a.purpose_label}</span> : null}
            {planned ? <span className="rounded-md bg-warning-soft px-2 py-px text-[11px] font-semibold text-warning">Planned</span> : null}
            <span className="ml-auto font-mono text-[11px] text-ink-muted">{a.code}</span>
            <Button type="button" variant="ghost" size="icon-sm" aria-label={`${a.can_edit ? "Edit" : "Open"} ${a.code}`} title={a.can_edit ? "Edit or delete" : "Open (read-only)"} onClick={onOpen}>
              {a.can_edit ? <Pencil className="size-3.5" /> : <Eye className="size-3.5" />}
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-ink-muted sm:hidden">{formatDayMon(a.activity_at)} · {formatTime(a.activity_at)} ·</span>
            <Link href={`/accounts/${a.account_id}`} className="rounded-full border border-line bg-surface-subtle px-2 py-px font-semibold text-ink hover:border-field-hover-border">
              {a.account_name}
            </Link>
            {a.initiative_id ? (
              <Link href={`/initiatives/${a.initiative_id}`} title={a.initiative_label} className="rounded-full bg-violet-50 px-2 py-px font-semibold text-violet-800 hover:bg-violet-100">
                {initiativeName}
              </Link>
            ) : null}
            <span className="text-ink-muted">by {a.owner_name}</span>
            {tasks ? (
              <Link
                href={`/tasks?view=all&closed=1&source_activity_id=${a.id}`}
                className="inline-flex items-center gap-1 rounded-full bg-warning-soft px-2 py-px font-semibold text-warning hover:underline"
              >
                <ListChecks className="size-3" aria-hidden />
                {tasks} follow-up task{tasks > 1 ? "s" : ""}
              </Link>
            ) : null}
          </div>
          {/* Notes are the main content (review A1). */}
          {a.notes ? (
            <p className="line-clamp-4 text-[13px] whitespace-pre-line text-ink-body">{a.notes}</p>
          ) : (
            <p className="text-[13px] text-ink-muted italic">No notes.</p>
          )}
        </article>
      </div>
    </div>
  );
}
