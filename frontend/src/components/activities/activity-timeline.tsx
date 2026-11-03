"use client";

import * as React from "react";
import Link from "next/link";
import { Lock, Pencil, Plus, Trash2 } from "lucide-react";

import { ConfirmationDialog } from "@/components/forms/confirmation-dialog";
import { EmptyState } from "@/components/forms/empty-state";
import { PaginationBar } from "@/components/forms/pagination-bar";
import { Card, LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/lib/api/client";
import { lookupLabel, useConfig } from "@/lib/api/config";
import { CONTEXT_LABELS, CONTEXT_ROUTES, useActivities, useDeleteActivity, type Activity, type ActivityQuery, type ContextType } from "@/lib/api/engagement";
import { formatDayMonYear } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";
import { ActivityFormDrawer } from "./activity-form-drawer";

export function formatWhen(iso: string): string {
  const d = new Date(iso);
  // Local date + time: the stored value is UTC, the reader thinks in local time.
  return `${formatDayMonYear(toLocalDate(d))} ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
}

function toLocalDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Vertical feed. `readOnly` hides edit actions (the consolidated account timeline). */
export function ActivityFeed({
  items,
  showContext,
  readOnly,
  onEdit,
}: {
  items: Activity[];
  showContext?: boolean;
  readOnly?: boolean;
  onEdit?: (a: Activity) => void;
}) {
  const config = useConfig();
  const remove = useDeleteActivity();
  const banner = usePageBanner();
  const [pendingDelete, setPendingDelete] = React.useState<Activity | null>(null);
  // Fixed at mount: "upcoming" only needs to be right to the minute.
  const [now] = React.useState(() => Date.now());

  return (
    <>
      <ol className="space-y-4">
        {items.map((a) => {
          const upcoming = new Date(a.activity_at).getTime() > now;
          return (
            <li key={a.id} className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900">{a.subject}</p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {lookupLabel(config.data, a.type_id)}
                    {a.purpose_id ? ` · ${lookupLabel(config.data, a.purpose_id)}` : ""} ·{" "}
                    <span className={cn(upcoming && "font-semibold text-violet-700")}>
                      {upcoming ? "Upcoming · " : ""}
                      {formatWhen(a.activity_at)}
                    </span>{" "}
                    · {a.created_by_name}
                  </p>
                </div>
                {readOnly ? null : a.can_edit ? (
                  <div className="flex shrink-0 gap-1">
                    <button type="button" aria-label="Edit activity" className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700" onClick={() => onEdit?.(a)}>
                      <Pencil className="size-4" />
                    </button>
                    <button type="button" aria-label="Delete activity" className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600" onClick={() => setPendingDelete(a)}>
                      <Trash2 className="size-4" />
                    </button>
                  </div>
                ) : (
                  <span className="flex items-center gap-1 text-[11px] text-slate-400" title="Activities are read-only 7 days after logging, and for anyone but their creator">
                    <Lock className="size-3" /> Read-only
                  </span>
                )}
              </div>
              {a.notes ? <p className="mt-2 text-sm whitespace-pre-wrap text-slate-700">{a.notes}</p> : null}
              {a.remarks ? <p className="mt-1 text-xs text-slate-500">Remarks: {a.remarks}</p> : null}
              {showContext ? (
                <Link
                  href={`${CONTEXT_ROUTES[a.context_type]}/${a.context_id}`}
                  className="mt-2 inline-flex rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700 hover:bg-[#E8F2FC] hover:text-[#1a4a7a]"
                >
                  {CONTEXT_LABELS[a.context_type]}: {a.context_label}
                </Link>
              ) : null}
            </li>
          );
        })}
      </ol>
      <ConfirmationDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => !open && setPendingDelete(null)}
        title="Delete activity?"
        message={pendingDelete ? `“${pendingDelete.subject}” will be removed.` : ""}
        confirmLabel="Delete"
        confirmVariant="destructive"
        onConfirm={() => {
          const target = pendingDelete;
          setPendingDelete(null);
          if (target)
            remove.mutate(target.id, {
              onSuccess: () => banner.showSuccess("Activity deleted."),
              onError: (err) => banner.showError(err instanceof ApiError ? err.message : "Could not delete the activity."),
            });
        }}
      />
    </>
  );
}

const PAGE_SIZE = 20;

/** Activity history of one record (or an account's consolidated timeline). */
export function RecordActivities({
  query,
  preset,
  readOnly,
  showContext,
  title = "Activities",
}: {
  query: Omit<ActivityQuery, "skip" | "limit">;
  preset?: { contextType: ContextType; contextId: string; label?: string };
  readOnly?: boolean;
  showContext?: boolean;
  title?: string;
}) {
  const [skip, setSkip] = React.useState(0);
  const [drawer, setDrawer] = React.useState<{ open: boolean; activity: Activity | null }>({ open: false, activity: null });
  const list = useActivities({ ...query, skip, limit: PAGE_SIZE });

  return (
    <Card
      title={title}
      subtitle={readOnly ? "Read-only: every activity on this account and its deals, interests and converted leads." : undefined}
      actions={
        preset ? (
          <Button size="sm" onClick={() => setDrawer({ open: true, activity: null })}>
            <Plus className="size-3.5" /> Log activity
          </Button>
        ) : null
      }
    >
      {list.isError ? (
        <QueryErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : list.isPending ? (
        <LoadingState />
      ) : list.data.total === 0 ? (
        <EmptyState>No activities yet.</EmptyState>
      ) : (
        <>
          <ActivityFeed items={list.data.items} readOnly={readOnly} showContext={showContext} onEdit={(a) => setDrawer({ open: true, activity: a })} />
          <PaginationBar skip={skip} limit={PAGE_SIZE} total={list.data.total} onPageChange={setSkip} />
        </>
      )}
      <ActivityFormDrawer open={drawer.open} activity={drawer.activity} preset={preset} onClose={() => setDrawer({ open: false, activity: null })} />
    </Card>
  );
}
