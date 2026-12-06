"use client";

import { UserRound } from "lucide-react";

import { EmptyState } from "@/components/forms/empty-state";
import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { type OwnedEntity, useOwnershipHistory } from "@/lib/api/ownership";
import { formatDayMonYear } from "@/lib/format-date";
import { cn } from "@/lib/utils";

/** "From <date> to <date>, X owned this record", newest first. The same rows whether the owner was changed on the
 *  record's edit screen or through Bulk Ownership Transfer. */
export function OwnershipHistory({ entityType, entityId, className }: { entityType: OwnedEntity; entityId: string; className?: string }) {
  const history = useOwnershipHistory(entityType, entityId);
  if (history.isPending) return <LoadingState label="Loading ownership…" />;
  if (history.isError) return <QueryErrorState error={history.error} onRetry={() => history.refetch()} />;
  const rows = [...history.data].reverse();
  if (rows.length === 0) return <EmptyState>No ownership recorded yet.</EmptyState>;
  return (
    <section className={className} aria-label="Ownership history">
      <h3 className="mb-2 text-sm font-bold text-ink">Ownership</h3>
      <ol className="flex flex-col gap-2">
        {rows.map((p, i) => {
          const current = p.to_date === null;
          return (
            <li
              key={`${p.owner_id}-${p.from_date}-${i}`}
              className={cn("flex gap-3 rounded-card border p-3 text-sm", current ? "border-brand/30 bg-brand-soft" : "border-line-soft bg-surface")}
            >
              <UserRound className={cn("mt-0.5 size-4 shrink-0", current ? "text-brand" : "text-ink-muted")} aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="text-ink">
                  <span className="font-semibold">{p.owner_name || "Unknown user"}</span>
                  {current ? <span className="ml-2 text-xs font-medium text-brand">Current owner</span> : null}
                </p>
                <p className="text-xs text-ink-muted">
                  {formatDayMonYear(p.from_date)} – {p.to_date ? formatDayMonYear(p.to_date) : "today"}
                </p>
                {p.reason || p.changed_by_name ? (
                  <p className="mt-1 text-xs text-ink-muted">
                    {p.reason ? <>Reason: {p.reason}</> : null}
                    {p.reason && p.changed_by_name ? " · " : null}
                    {p.changed_by_name ? <>Transferred by {p.changed_by_name}</> : null}
                  </p>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
