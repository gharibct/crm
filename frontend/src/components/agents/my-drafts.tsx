"use client";

import { EmptyState } from "@/components/forms/empty-state";
import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { useCancelCapture, useDrafts } from "@/lib/api/agents";
import { CHANNEL_LABELS } from "@/lib/api/assistant";
import { ApiError } from "@/lib/api/client";
import { formatDayMon } from "@/lib/format-date";
import { usePageBanner } from "@/stores/page-banner";
import { CaptureStatusChip } from "./draft-card";

/** Open drafts of the capture agent, from any channel (docs/AI_AGENTS.md 6.7). */
export function MyDrafts({ onOpen }: { onOpen: (id: string) => void }) {
  const drafts = useDrafts();
  const cancel = useCancelCapture();
  const banner = usePageBanner();
  if (drafts.isPending) return <LoadingState />;
  if (drafts.isError) return <QueryErrorState error={drafts.error} onRetry={() => drafts.refetch()} className="py-8" />;
  if (!drafts.data.length) return <EmptyState>No open drafts.</EmptyState>;
  return (
    <ul className="divide-y divide-line-soft">
      {drafts.data.map((d) => (
        <li key={d.id} className="space-y-1.5 px-2 py-2.5">
          <p className="truncate text-sm font-medium text-ink" title={d.title}>
            {d.title}
          </p>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-muted">
            <CaptureStatusChip status={d.status} />
            <span>{CHANNEL_LABELS[d.channel] ?? d.channel}</span>
            {d.status === "waiting_account_approval" ? null : <span>· expires {formatDayMon(d.expires_at)}</span>}
          </div>
          <div className="flex gap-1.5">
            <Button size="sm" variant="outline" onClick={() => onOpen(d.id)}>
              Open
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={cancel.isPending}
              onClick={() =>
                cancel.mutate(d.id, {
                  onSuccess: () => banner.showSuccess("Draft cancelled."),
                  onError: (err) => banner.showError(err instanceof ApiError ? err.message : "Could not cancel the draft."),
                })
              }
            >
              Cancel
            </Button>
          </div>
        </li>
      ))}
    </ul>
  );
}
