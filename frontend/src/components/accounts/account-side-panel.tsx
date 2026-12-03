"use client";

import { Plus } from "lucide-react";

import { activityTypeStyle } from "@/components/activities/activity-type-style";
import { Button } from "@/components/ui/button";
import type { Account } from "@/lib/api/accounts";
import { lookupsOf, useConfig } from "@/lib/api/config";
import { formatDayMonYear } from "@/lib/format-date";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

// Right column of the account record (review items 8 and 10; Designed by dev on the opportunity record's rail): a
// tinted "Record something now" card (one click per activity type, plus a task) and order value by financial year.
// The account details moved to the Overview tab (user decision 2026-11-24).

function Panel({ title, children, className }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <section aria-label={title} className={cn("rounded-card border border-glass-line bg-glass-card p-5 shadow-card backdrop-blur-[var(--blur-card)] sm:p-6", className)}>
      <h2 className="mb-3.5 text-md font-semibold text-ink">{title}</h2>
      {children}
    </section>
  );
}

function RecordNow({ logReason, onLog, onTask }: { logReason: string | null; onLog: (typeId: string) => void; onTask: () => void }) {
  const types = lookupsOf(useConfig().data, "ACTIVITY_TYPE");
  return (
    <section aria-label="Record something now" className="rounded-card border border-surface bg-tint p-5 shadow-card sm:p-6">
      <h2 className="text-lg font-semibold text-ink">Record something now</h2>
      <p className="mt-1 mb-3.5 text-xs text-ink-muted">
        {logReason ?? "Logged here, it's linked to this account. Pick an opportunity in the drawer to link it there too."}
      </p>
      <div className="grid grid-cols-2 gap-2">
        {types.map((t) => {
          const { Icon } = activityTypeStyle(t.label);
          return (
            <button
              key={t.id}
              type="button"
              disabled={!!logReason}
              onClick={() => onLog(t.id)}
              className="inline-flex h-10 items-center justify-start gap-2 truncate rounded-control border border-glass-line bg-glass px-2.5 text-xs font-medium text-ink shadow-card hover:bg-surface disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span aria-hidden className={cn("grid size-6 flex-none place-items-center rounded-full", activityTypeStyle(t.label).tile)}>
                <Icon className="size-3.5" />
              </span>
              <span className="truncate">{t.label}</span>
            </button>
          );
        })}
      </div>
      <Button type="button" onClick={onTask} className="mt-2.5 h-10 w-full justify-center">
        <Plus className="size-4" aria-hidden /> Add task
      </Button>
    </section>
  );
}

/** Bars scaled to the best year; the current financial year is drawn in the brand colour. */
function OrderValueByYear({ a }: { a: Account }) {
  const rows = a.order_value_by_fy;
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <Panel title="Order value by financial year">
      {rows.length === 0 ? (
        <p className="text-sm text-ink-muted">No confirmed orders yet.</p>
      ) : (
        <div className="flex flex-col gap-2 text-sm tabular-nums">
          {rows.map((r) => {
            const current = r.fy === a.current_fy;
            return (
              <div key={r.fy} className="grid grid-cols-[64px_minmax(0,1fr)_72px] items-center gap-2">
                <span>{r.fy}</span>
                <span className="h-2 rounded-2xs bg-bar-track" aria-hidden>
                  <span className={cn("block h-full rounded-2xs", current ? "bg-brand" : "bg-chart-step")} style={{ width: `${Math.max((r.value / max) * 100, 2)}%` }} />
                </span>
                <span className={cn("text-right", current && "font-semibold")}>{formatMoney(r.value)}</span>
              </div>
            );
          })}
        </div>
      )}
      {a.first_order_date ? (
        <p className="mt-2.5 text-xs text-ink-muted">
          First order {formatDayMonYear(a.first_order_date)}
          {a.last_order_date ? ` · last order ${formatDayMonYear(a.last_order_date)}` : ""}
        </p>
      ) : null}
    </Panel>
  );
}

export function AccountSidePanel({
  account,
  logReason,
  onLog,
  onTask,
}: {
  account: Account;
  logReason: string | null;
  onLog: (typeId: string) => void;
  onTask: () => void;
}) {
  return (
    <aside aria-label="Account summary" className="flex min-w-0 flex-col gap-4">
      <RecordNow logReason={logReason} onLog={onLog} onTask={onTask} />
      <OrderValueByYear a={account} />
    </aside>
  );
}
