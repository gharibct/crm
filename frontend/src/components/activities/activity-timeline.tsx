"use client";

import * as React from "react";
import Link from "next/link";
import { Paperclip, Pencil, Plus, Trash2 } from "lucide-react";

import { ConfirmationDialog } from "@/components/forms/confirmation-dialog";
import { EmptyState } from "@/components/forms/empty-state";
import { PaginationBar } from "@/components/forms/pagination-bar";
import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import type { UrlFilter } from "@/hooks/use-url-filter";
import { ApiError } from "@/lib/api/client";
import { recordHref, useActivities, useDeleteActivity, type Activity } from "@/lib/api/engagement";
import { formatDayMonYear } from "@/lib/format-date";
import { usePageBanner } from "@/stores/page-banner";
import { ActivityFormDrawer, type ActivityPreset } from "./activity-form-drawer";

const PAGE = 20;

/** Activity history for any filter: the consolidated account timeline (account_id),
 *  one opportunity, one contact's interactions, or the whole Activity List. */
export function ActivityTimeline({ filter, preset, canLog = true }: { filter: UrlFilter; preset?: ActivityPreset; canLog?: boolean }) {
  const [skip, setSkip] = React.useState(0);
  const list = useActivities(filter, skip, PAGE);
  const remove = useDeleteActivity();
  const banner = usePageBanner();
  const [editing, setEditing] = React.useState<Activity | null>(null);
  const [creating, setCreating] = React.useState(false);
  const [deleting, setDeleting] = React.useState<Activity | null>(null);

  return (
    <div>
      {canLog ? (
        <div className="mb-3 flex justify-end">
          <Button size="sm" onClick={() => setCreating(true)}>
            <Plus className="size-3.5" /> Log activity
          </Button>
        </div>
      ) : null}
      {list.isLoading ? (
        <LoadingState />
      ) : list.isError ? (
        <QueryErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data?.items.length ? (
        <EmptyState>No activities recorded.</EmptyState>
      ) : (
        <>
          <ol className="space-y-2">
            {list.data.items.map((a) => (
              <li key={a.id} className="rounded-lg border border-line bg-surface p-3 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-line-soft px-2 py-0.5 text-xs font-semibold text-ink-body">{a.type_label}</span>
                      {a.purpose_label ? <span className="text-xs text-ink-muted">{a.purpose_label}</span> : null}
                      <span className="text-xs text-ink-muted">{formatDayMonYear(a.activity_at)}</span>
                      <span className="font-mono text-2xs text-field-placeholder">{a.code}</span>
                    </div>
                    <button type="button" className="mt-1 text-left font-semibold text-ink hover:underline" onClick={() => setEditing(a)}>
                      {a.subject}
                    </button>
                    <div className="mt-0.5 text-xs text-ink-muted">
                      <Link href={`/accounts/${a.account_id}`} className="hover:underline">{a.account_name}</Link>
                      {recordHref(a) ? (
                        <>
                          {" · "}
                          <Link href={recordHref(a)!} className="hover:underline">{a.record_label}</Link>
                        </>
                      ) : null}
                      {" · "}by {a.owner_name}
                      {a.contacts.length ? ` · with ${a.contacts.map((c) => c.name).join(", ")}` : ""}
                      {a.task_count ? ` · ${a.task_count} follow-up task${a.task_count > 1 ? "s" : ""}` : ""}
                    </div>
                    {a.notes ? <p className="mt-1 line-clamp-2 text-ink-body">{a.notes}</p> : null}
                  </div>
                  <div className="flex gap-1">
                    <Button variant="ghost" size="sm" aria-label="Open" onClick={() => setEditing(a)}>
                      {a.can_edit ? <Pencil className="size-4" /> : <Paperclip className="size-4" />}
                    </Button>
                    <Button variant="ghost" size="sm" aria-label="Delete" disabled={!a.can_edit} title={a.can_edit ? undefined : (a.locked_reason ?? "Only the creator, within 7 days")} onClick={() => setDeleting(a)}>
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                </div>
              </li>
            ))}
          </ol>
          <PaginationBar skip={skip} limit={PAGE} total={list.data.total} onPageChange={setSkip} />
        </>
      )}
      <ActivityFormDrawer open={creating || !!editing} activity={editing} preset={creating ? preset : undefined} onClose={() => { setCreating(false); setEditing(null); }} />
      <ConfirmationDialog
        open={!!deleting}
        onOpenChange={(o) => (o ? undefined : setDeleting(null))}
        title="Delete activity?"
        message={`${deleting?.code} · ${deleting?.subject} will be removed.`}
        onConfirm={() =>
          deleting &&
          remove.mutate(deleting.id, {
            onSuccess: () => { banner.showSuccess("Activity deleted."); setDeleting(null); },
            onError: (err) => banner.showError(err instanceof ApiError ? err.message : "Could not delete the activity."),
          })
        }
      />
    </div>
  );
}
