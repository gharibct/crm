"use client";

import * as React from "react";
import { ListChecks, Pencil, Trash2 } from "lucide-react";

import { ConfirmationDialog } from "@/components/forms/confirmation-dialog";
import { GatedButton } from "@/components/forms/gated-button";
import { Pager, PillTabs } from "@/components/shared/glass-kit";
import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import type { UrlFilter } from "@/hooks/use-url-filter";
import { ApiError } from "@/lib/api/client";
import { lookupLabel, useConfig } from "@/lib/api/config";
import { useActivities, useActivityTypeCounts, useDeleteActivity, type Activity } from "@/lib/api/engagement";
import { formatDayMon, formatTime } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import type { CaptureContext } from "@/lib/api/agents";
import { usePageBanner } from "@/stores/page-banner";
import { CreateFromTextButton } from "@/components/agents/create-from-text";
import { ActivityFormDrawer, type ActivityPreset } from "./activity-form-drawer";
import { LogActivitySplitButton } from "./log-activity-split-button";

// Activity timeline (UX redesign, the record's Activities tab): newest first in period blocks (Upcoming, This
// week, Last week, then by month) with a heading and a count, a date column, one dot per activity on a line that
// runs dot to dot inside a block, and type filters as pill tabs (server-side, counts from /activities/type-counts).

const PAGE = 20;
const LOCK_REASON = "Only whoever logged it can change it, within 7 days of logging it.";
const DAY = 86_400_000;

function startOfWeek(now: number) {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime() - ((d.getDay() + 6) % 7) * DAY; // Monday
}

/** [heading, activities] blocks in display order. */
function periodBlocks(items: Activity[], now: number): [string, Activity[]][] {
  const week = startOfWeek(now);
  const out: [string, Activity[]][] = [];
  for (const a of items) {
    const t = new Date(a.activity_at).getTime();
    const key =
      t > now
        ? "Upcoming"
        : t >= week
          ? "This week"
          : t >= week - 7 * DAY
            ? "Last week"
            : new Date(t).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
    if (!out.length || out[out.length - 1][0] !== key) out.push([key, []]);
    out[out.length - 1][1].push(a);
  }
  return out;
}

export function ActivityTimelineCards({
  filter,
  preset,
  logReason = null,
  description,
  capture,
}: {
  filter: UrlFilter;
  preset?: ActivityPreset;
  // Why logging is unavailable (null = available).
  logReason?: string | null;
  description?: string;
  /** The record "Create from text" starts from (accounts and opportunities). */
  capture?: { context: CaptureContext; label: string };
}) {
  const cfg = useConfig().data;
  const [typeId, setTypeId] = React.useState("");
  const [skip, setSkip] = React.useState(0);
  const list = useActivities({ ...filter, type_id: typeId }, skip, PAGE);
  const counts = useActivityTypeCounts(filter);
  const remove = useDeleteActivity();
  const banner = usePageBanner();
  const [drawer, setDrawer] = React.useState<{ activity: Activity | null; typeId?: string } | null>(null);
  const [deleting, setDeleting] = React.useState<Activity | null>(null);

  const total = (counts.data ?? []).reduce((a, c) => a + c.count, 0);
  // "Upcoming" = after the moment the list was fetched (keeps render pure; refreshes with the data).
  const now = list.dataUpdatedAt;
  const items = list.data?.items ?? [];
  const tabs = [
    { key: "", label: "All", count: total },
    ...[...(counts.data ?? [])].sort((a, b) => b.count - a.count).map((c) => ({ key: c.type_id, label: lookupLabel(cfg, c.type_id) || "Other", count: c.count })),
  ];

  return (
    <section aria-label="Activity timeline" className="rounded-card border border-glass-line bg-glass-card p-5 shadow-card backdrop-blur-[var(--blur-card)] sm:p-6">
      <div className="mb-4 flex flex-wrap items-start gap-3">
        <div className="min-w-0">
          <h2 className="text-md font-semibold text-ink">Activity timeline</h2>
          {description ? <p className="mt-1 text-xs text-ink-muted">{description}</p> : null}
        </div>
        <div className="ml-auto flex flex-wrap gap-2">
          {capture ? <CreateFromTextButton {...capture} /> : null}
          <LogActivitySplitButton reason={logReason} onLog={(t) => setDrawer({ activity: null, typeId: t })} />
        </div>
      </div>

      {total > 0 ? (
        <PillTabs
          label="Filter by type"
          className="mb-5"
          value={typeId}
          onChange={(id) => {
            setTypeId(id);
            setSkip(0);
          }}
          tabs={tabs}
        />
      ) : null}

      {list.isLoading ? (
        <LoadingState />
      ) : list.isError ? (
        <QueryErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : items.length === 0 ? (
        <div className="px-3 py-9 text-center text-sm text-ink-muted">
          <b className="mb-1 block font-medium text-ink-body">No activities</b>
          {typeId ? "Nothing of this type yet." : "Nothing logged yet."}
        </div>
      ) : (
        <>
          {periodBlocks(items, now).map(([heading, block], bi) => (
            <section key={heading} aria-label={heading} className={cn(bi > 0 && "mt-7")}>
              <h3 className="mb-3.5 flex items-baseline gap-2 text-lg font-semibold text-ink">
                {heading}
                <small className="text-xs font-medium text-ink-muted">{block.length}</small>
              </h3>
              <ol>
                {block.map((a, i) => (
                  <TimelineRow
                    key={a.id}
                    activity={a}
                    last={i === block.length - 1}
                    upcoming={heading === "Upcoming"}
                    onOpen={() => setDrawer({ activity: a })}
                    onDelete={() => setDeleting(a)}
                  />
                ))}
              </ol>
            </section>
          ))}
          {(list.data?.total ?? 0) > PAGE ? (
            <div className="-mx-5 mt-4 sm:-mx-6">
              <Pager skip={skip} limit={PAGE} total={list.data?.total ?? 0} onPage={setSkip} />
            </div>
          ) : null}
        </>
      )}

      <ActivityFormDrawer
        open={!!drawer}
        activity={drawer?.activity ?? null}
        preset={drawer && !drawer.activity && preset ? { ...preset, type_id: drawer.typeId } : undefined}
        onClose={() => setDrawer(null)}
      />
      <ConfirmationDialog
        open={!!deleting}
        onOpenChange={(o) => (o ? undefined : setDeleting(null))}
        title="Delete activity?"
        message={`${deleting?.code} · ${deleting?.subject} will be removed.`}
        onConfirm={() =>
          deleting &&
          remove.mutate(deleting.id, {
            onSuccess: () => {
              banner.showSuccess("Activity deleted.");
              setDeleting(null);
            },
            onError: (err) => banner.showError(err instanceof ApiError ? err.message : "Could not delete the activity."),
          })
        }
      />
    </section>
  );
}

function TimelineRow({
  activity: a,
  last,
  upcoming,
  onOpen,
  onDelete,
}: {
  activity: Activity;
  last: boolean;
  upcoming: boolean;
  onOpen: () => void;
  onDelete: () => void;
}) {
  const people = [a.owner_name, ...a.contacts.map((c) => c.name)].filter(Boolean).join(", ");
  const tags = [a.type_label, a.purpose_label, a.follow_up_required ? "Follow-up required" : ""].filter(Boolean);
  const weekday = new Date(a.activity_at).toLocaleDateString("en-GB", { weekday: "short" });
  return (
    <li className={cn("grid grid-cols-[96px_18px_minmax(0,1fr)] gap-3.5", !last && "pb-[18px]")}>
      <div className="text-xs leading-[1.4] whitespace-nowrap text-ink-muted">
        <b className="block text-sm font-medium text-ink-body">
          {formatDayMon(a.activity_at)} <span className="font-normal text-ink-muted">{weekday}</span>
        </b>
        {formatTime(a.activity_at)}
      </div>
      <div aria-hidden className="relative flex justify-center">
        <span
          className={cn(
            "relative z-10 mt-[5px] size-2.5 rounded-full",
            upcoming ? "bg-upcoming shadow-[0_0_0_3px_var(--color-warning-soft)]" : "bg-forecast-commit shadow-[0_0_0_3px_var(--color-info-soft)]",
          )}
        />
        {!last ? <span className="absolute top-2.5 -bottom-7 w-0.5 rounded-full bg-field-border" /> : null}
      </div>
      <div className="min-w-0">
        <div className="flex flex-wrap items-start gap-x-3">
          <b className="min-w-0 flex-1 text-sm font-medium text-ink">{a.subject}</b>
          <span className="flex flex-none items-center gap-1">
            <button type="button" onClick={onOpen} aria-label={a.can_edit ? `Edit ${a.subject}` : `Open ${a.subject}`} className="rounded-md p-1 text-ink-muted hover:bg-brand-wash hover:text-ink">
              <Pencil className="size-3.5" />
            </button>
            <GatedButton type="button" variant="ghost" size="icon-sm" reason={a.can_edit ? null : (a.locked_reason ?? LOCK_REASON)} aria-label={`Delete ${a.subject}`} onClick={onDelete}>
              <Trash2 className="size-3.5" />
            </GatedButton>
          </span>
        </div>
        {a.notes ? <p className="mt-1 text-sm whitespace-pre-line text-ink-muted">{a.notes}</p> : null}
        <p className="mt-1 text-xs text-ink-muted">
          {people}
          <span className="ml-2 font-mono text-2xs">{a.code}</span>
        </p>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {tags.map((t) => (
            <span key={t} className="inline-flex h-5 items-center rounded-sm bg-brand-wash px-[7px] text-2xs font-medium text-ink-muted">
              {t}
            </span>
          ))}
          {a.task_count ? (
            <span className="inline-flex h-5 items-center gap-1 rounded-sm bg-brand-wash px-[7px] text-2xs font-medium text-ink-muted">
              <ListChecks className="size-3" aria-hidden />
              {a.task_count} follow-up task{a.task_count > 1 ? "s" : ""}
            </span>
          ) : null}
        </div>
      </div>
    </li>
  );
}
