"use client";

import * as React from "react";
import { Pencil, Plus } from "lucide-react";

import { EmptyState } from "@/components/forms/empty-state";
import { GatedButton } from "@/components/forms/gated-button";
import { PaginationBar } from "@/components/forms/pagination-bar";
import { StatusBadge } from "@/components/forms/status-badge";
import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { useFitPageSize } from "@/hooks/use-fit-page-size";
import type { UrlFilter } from "@/hooks/use-url-filter";
import { useTask, useTasks, type Task } from "@/lib/api/engagement";
import { formatDayMonYear } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import { taskEditBlock } from "./task-actions";
import { TaskFormDrawer, type TaskPreset } from "./task-form-drawer";

/** Task list for any filter; overdue tasks are highlighted. `openId` opens one directly (notification links). */
export function TaskList({ filter, preset, canCreate = true, openId }: { filter: UrlFilter; preset?: TaskPreset; canCreate?: boolean; openId?: string }) {
  const [skip, setSkip] = React.useState(0);
  const PAGE = useFitPageSize(58);
  const list = useTasks(filter, skip, PAGE);
  const [selected, setSelected] = React.useState<Task | null>(null);
  const [creating, setCreating] = React.useState(false);
  const linked = useTask(openId && !selected ? openId : null);
  const [dismissedLink, setDismissedLink] = React.useState(false);
  const current = selected ?? (!dismissedLink ? linked.data ?? null : null);

  return (
    <div>
      {canCreate ? (
        <div className="mb-3 flex justify-end">
          <Button size="sm" onClick={() => setCreating(true)}>
            <Plus className="size-3.5" /> New task
          </Button>
        </div>
      ) : null}
      {list.isLoading ? (
        <LoadingState />
      ) : list.isError ? (
        <QueryErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data?.items.length ? (
        <EmptyState>No tasks.</EmptyState>
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border border-table-border bg-white">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-table-head-border bg-table-head-bg text-left text-xs font-bold tracking-wide text-table-head-fg uppercase">
                  <th className="px-3 py-3">Task</th>
                  <th className="px-3 py-3">Related to</th>
                  <th className="px-3 py-3">Assigned to</th>
                  <th className="px-3 py-3">Due</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3 py-3"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-table-divider">
                {list.data.items.map((t) => (
                  <tr key={t.id} className={cn("cursor-pointer hover:bg-slate-50", t.is_overdue && "bg-red-50/60")} onClick={() => setSelected(t)}>
                    <td className="px-3 py-2.5">
                      <div className="font-semibold text-slate-900">{t.title}</div>
                      <div className="font-mono text-[11px] text-slate-400">{t.code}</div>
                    </td>
                    <td className="px-3 py-2.5 text-xs text-slate-600">
                      {t.initiative_label || t.account_name || "—"}
                      {t.source_activity_label ? <div className="text-slate-400">from {t.source_activity_label}</div> : null}
                    </td>
                    <td className="px-3 py-2.5 text-slate-700">
                      {t.assignee_name}
                      <div className="text-xs text-slate-400">by {t.assigned_by_name}</div>
                    </td>
                    <td className={cn("px-3 py-2.5 whitespace-nowrap", t.is_overdue ? "font-semibold text-red-700" : "text-slate-700")}>{formatDayMonYear(t.due_date)}</td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap gap-1">
                        <StatusBadge value={t.status} />
                        {t.is_overdue ? <StatusBadge value="Overdue" /> : null}
                      </div>
                    </td>
                    <td className="px-3 py-1.5 text-right" onClick={(e) => e.stopPropagation()}>
                      <GatedButton reason={taskEditBlock(t)} variant="ghost" size="icon" aria-label={`Edit ${t.title}`} title={`Edit ${t.title}`} onClick={() => setSelected(t)}>
                        <Pencil className="size-4" />
                      </GatedButton>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <PaginationBar skip={skip} limit={PAGE} total={list.data.total} onPageChange={setSkip} />
        </>
      )}
      <TaskFormDrawer
        open={creating || !!current}
        task={creating ? null : current}
        preset={creating ? preset : undefined}
        onClose={() => {
          setCreating(false);
          setSelected(null);
          setDismissedLink(true);
        }}
      />
    </div>
  );
}
