"use client";

import * as React from "react";
import { ChevronDown, ExternalLink, ListChecks, Plus, Trash2, Users as UsersIcon, CalendarDays, AlignLeft } from "lucide-react";

import { ConfirmationDialog } from "@/components/forms/confirmation-dialog";
import { EmptyState } from "@/components/forms/empty-state";
import { GatedButton } from "@/components/forms/gated-button";
import { PaginationBar } from "@/components/forms/pagination-bar";
import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { UrlFilter } from "@/hooks/use-url-filter";
import { ApiError } from "@/lib/api/client";
import { lookupLabel, lookupsOf, useConfig } from "@/lib/api/config";
import { useActivities, useActivityTypeCounts, useDeleteActivity, type Activity } from "@/lib/api/engagement";
import { formatDateTime, formatDayMon, formatTime } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";
import { ActivityFormDrawer, type ActivityPreset } from "./activity-form-drawer";
import { activityTypeStyle } from "./activity-type-style";

// Activity timeline (redesign 2026-11): newest first, split into Upcoming (dated
// after now) and Past, with type filters (server-side, counts from
// /activities/type-counts), expandable cards and a Log activity split button that
// opens the existing activity drawer, optionally with the type chosen.

const PAGE = 20;
const LOCK_REASON = "Only whoever logged it can change it, within 7 days of logging it.";

export function ActivityTimelineCards({
  filter,
  preset,
  logReason = null,
  description,
}: {
  filter: UrlFilter;
  preset?: ActivityPreset;
  // Why logging is unavailable (null = available).
  logReason?: string | null;
  description?: string;
}) {
  const cfg = useConfig().data;
  const [typeId, setTypeId] = React.useState("");
  const [skip, setSkip] = React.useState(0);
  const list = useActivities({ ...filter, type_id: typeId }, skip, PAGE);
  const counts = useActivityTypeCounts(filter);
  const remove = useDeleteActivity();
  const banner = usePageBanner();
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [drawer, setDrawer] = React.useState<{ activity: Activity | null; typeId?: string } | null>(null);
  const [deleting, setDeleting] = React.useState<Activity | null>(null);

  const pickType = (id: string) => {
    setTypeId(id);
    setSkip(0);
  };
  const total = (counts.data ?? []).reduce((a, c) => a + c.count, 0);
  // "Upcoming" = after the moment the list was fetched (keeps render pure; refreshes with the data).
  const now = list.dataUpdatedAt;
  const items = list.data?.items ?? [];
  const logTypes = lookupsOf(cfg, "ACTIVITY_TYPE");

  return (
    <section aria-label="Activity timeline" className="flex flex-col gap-3.5 rounded-xl border border-line bg-surface px-5 pt-4 pb-5">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div>
          <h2 className="text-[15px] font-semibold text-ink">Activity timeline</h2>
          {description ? <p className="text-xs text-ink-muted">{description}</p> : null}
        </div>
        <div className="flex">
          <GatedButton reason={logReason} size="lg" className="rounded-r-none" onClick={() => setDrawer({ activity: null })}>
            <Plus className="size-4" /> Log activity
          </GatedButton>
          <DropdownMenu>
            <DropdownMenuTrigger asChild disabled={!!logReason}>
              <Button size="icon-lg" aria-label="Choose activity type" className="rounded-l-none border-l border-l-brand-divider" disabled={!!logReason}>
                <ChevronDown className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="w-56">
              {logTypes.map((t) => {
                const { Icon, tile } = activityTypeStyle(t.label);
                return (
                  <DropdownMenuItem key={t.id} onSelect={() => setDrawer({ activity: null, typeId: t.id })}>
                    <span className={cn("flex size-6.5 items-center justify-center rounded-md", tile)} aria-hidden>
                      <Icon className="size-3.5" />
                    </span>
                    {t.label}
                  </DropdownMenuItem>
                );
              })}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {counts.data && counts.data.length > 0 ? (
        <div role="group" aria-label="Filter by type" className="flex flex-wrap gap-1.5">
          <TypeChip on={!typeId} label="All" count={total} onClick={() => pickType("")} />
          {[...counts.data]
            .sort((a, b) => b.count - a.count)
            .map((c) => (
              <TypeChip key={c.type_id} on={typeId === c.type_id} label={lookupLabel(cfg, c.type_id) || "Other"} count={c.count} onClick={() => pickType(c.type_id)} />
            ))}
        </div>
      ) : null}

      {list.isLoading ? (
        <LoadingState />
      ) : list.isError ? (
        <QueryErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState>{typeId ? `No ${lookupLabel(cfg, typeId) || "such"} activities.` : "No activities logged yet."}</EmptyState>
      ) : (
        <>
          <ol className="flex flex-col">
            {items.map((a, i) => {
              const upcoming = new Date(a.activity_at).getTime() > now;
              const prevUpcoming = i > 0 && new Date(items[i - 1].activity_at).getTime() > now;
              const header = i === 0 || upcoming !== prevUpcoming ? (upcoming ? "Upcoming" : "Past") : null;
              return (
                <li key={a.id}>
                  {header ? (
                    <div className={cn("pb-1.5 text-[11px] font-bold tracking-widest uppercase sm:pl-[98px]", upcoming ? "text-warning" : "text-ink-muted", i > 0 && "pt-2.5")}>
                      {header}
                    </div>
                  ) : null}
                  <TimelineRow
                    activity={a}
                    upcoming={upcoming}
                    open={openId === a.id}
                    onToggle={() => setOpenId(openId === a.id ? null : a.id)}
                    onOpenDrawer={() => setDrawer({ activity: a })}
                    onDelete={() => setDeleting(a)}
                  />
                </li>
              );
            })}
          </ol>
          <PaginationBar skip={skip} limit={PAGE} total={list.data?.total ?? 0} onPageChange={setSkip} />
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

function TypeChip({ on, label, count, onClick }: { on: boolean; label: string; count: number; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "h-7.5 rounded-full border px-3 text-[13px] font-semibold",
        on ? "border-brand bg-brand text-white" : "border-line bg-surface text-ink-body hover:border-field-hover-border"
      )}
    >
      {label} <span className="tabular-nums opacity-70">{count}</span>
    </button>
  );
}

function TimelineRow({
  activity: a,
  upcoming,
  open,
  onToggle,
  onOpenDrawer,
  onDelete,
}: {
  activity: Activity;
  upcoming: boolean;
  open: boolean;
  onToggle: () => void;
  onOpenDrawer: () => void;
  onDelete: () => void;
}) {
  const { Icon, tile } = activityTypeStyle(a.type_label);
  const bodyId = React.useId();
  const accent = upcoming ? "text-upcoming-fg" : open ? "text-brand" : "text-ink-muted";
  const people = [a.owner_name, ...a.contacts.map((c) => c.name)].filter(Boolean).join(", ");
  const tags = [a.purpose_label, a.follow_up_required ? "Follow-up required" : "", a.task_count ? `${a.task_count} follow-up task${a.task_count > 1 ? "s" : ""}` : ""].filter(Boolean);

  return (
    <div className="grid grid-cols-[18px_40px_minmax(0,1fr)] gap-x-3 sm:grid-cols-[76px_22px_48px_minmax(0,1fr)]">
      {/* Time column (hidden on phones, where the card shows the date). */}
      <div className="hidden pt-3 text-right tabular-nums sm:block">
        <div className={cn("text-sm font-semibold", upcoming ? "text-upcoming-fg" : open ? "text-brand" : "text-ink-muted")}>{formatTime(a.activity_at)}</div>
        <div className={cn("text-xs", accent)}>{formatDayMon(a.activity_at)}</div>
      </div>
      {/* Rail and dot */}
      <div aria-hidden className="relative">
        <div className="absolute top-0 bottom-0 left-2 w-0.5 bg-line sm:left-2.5" />
        <div
          className={cn(
            "absolute rounded-full",
            open || upcoming ? "top-[15px] left-[1px] size-4 border-3 border-surface sm:left-[3px]" : "top-[17px] left-[3px] size-3 border-2 border-field-border bg-surface sm:left-[5px]",
            upcoming && "bg-upcoming ring-2 ring-upcoming-ring",
            open && !upcoming && "bg-brand ring-2 ring-brand-border"
          )}
        />
      </div>
      {/* Type tile */}
      <div className="pt-1.5">
        <span className={cn("flex size-10 items-center justify-center rounded-xl shadow-sm sm:size-11", tile)} aria-hidden>
          <Icon className="size-5" />
        </span>
      </div>
      {/* Card */}
      <div className="min-w-0 pt-1 pb-2.5">
        <div className={cn("rounded-xl shadow-sm", open ? "border-2 border-timeline-open bg-brand-wash" : "border border-line bg-surface")}>
          <button type="button" aria-expanded={open} aria-controls={bodyId} onClick={onToggle} className="block w-full px-3.5 py-3 text-left">
            <span className="flex flex-wrap items-center gap-2">
              <span className={cn("font-bold", open ? "text-[15px] text-brand" : "text-sm text-ink")}>{a.subject}</span>
              <span
                className={cn(
                  "rounded-md border px-2 py-px text-[11px] font-semibold",
                  upcoming ? "border-upcoming-ring bg-warning-soft text-warning" : "border-brand-border-soft bg-brand-soft text-brand-dark"
                )}
              >
                {upcoming ? "Upcoming" : a.type_label}
              </span>
            </span>
            <span className={cn("mt-0.5 block text-[13px] text-ink-body", !open && "line-clamp-1")}>
              <span className="sm:hidden">{formatDateTime(a.activity_at)} · </span>
              {upcoming ? `${a.type_label} · ` : ""}
              {/* Collapsed: the first line of the notes. Open: notes show in full below. */}
              {open ? a.purpose_label || a.type_label : a.notes || a.purpose_label || "No notes"}
            </span>
          </button>
          {open ? (
            <div id={bodyId} className="mx-3.5 flex flex-col gap-2 border-t border-line pt-2.5 pb-3 text-[13px] text-ink-body">
              <span className="flex items-center gap-2.5">
                <CalendarDays className="size-4 flex-none" aria-hidden />
                {formatDateTime(a.activity_at)}
                <span className="font-mono text-[11px] text-ink-muted">{a.code}</span>
              </span>
              <span className="flex items-center gap-2.5">
                <UsersIcon className="size-4 flex-none" aria-hidden />
                {people}
              </span>
              <span className="flex items-start gap-2.5">
                <AlignLeft className="mt-0.5 size-4 flex-none" aria-hidden />
                <span className="whitespace-pre-line">{a.notes || "No notes."}</span>
              </span>
              {tags.length ? (
                <span className="flex flex-wrap gap-1.5">
                  {tags.map((t) => (
                    <span key={t} className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-2.5 py-0.5 text-xs font-semibold text-brand-dark">
                      {t.includes("task") ? <ListChecks className="size-3" aria-hidden /> : null}
                      {t}
                    </span>
                  ))}
                </span>
              ) : null}
              <span className="flex gap-2 pt-1">
                <Button type="button" variant="outline" size="sm" onClick={onOpenDrawer}>
                  <ExternalLink className="size-3.5" /> {a.can_edit ? "Open / edit" : "Open"}
                </Button>
                <GatedButton type="button" variant="outline" size="sm" reason={a.can_edit ? null : LOCK_REASON} onClick={onDelete}>
                  <Trash2 className="size-3.5" /> Delete
                </GatedButton>
              </span>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
