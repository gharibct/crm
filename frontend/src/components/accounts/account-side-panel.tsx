"use client";

import Link from "next/link";
import { Plus } from "lucide-react";

import { activityTypeStyle } from "@/components/activities/activity-type-style";
import { InfoList } from "@/components/shared/page-shell";
import type { Account } from "@/lib/api/accounts";
import { lookupsOf, useConfig } from "@/lib/api/config";
import { formatDayMonYear } from "@/lib/format-date";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

// Right column of the account page (review items 8 and 10): a highlighted "Record something now"
// card (one click per activity type, plus a task), account details, and order value by
// financial year.

function Panel({ title, children, className }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-xl border border-line bg-surface px-4 py-3.5", className)}>
      <h2 className="mb-2.5 text-[15px] font-semibold text-ink">{title}</h2>
      {children}
    </section>
  );
}

function RecordNow({ logReason, onLog, onTask }: { logReason: string | null; onLog: (typeId: string) => void; onTask: () => void }) {
  const types = lookupsOf(useConfig().data, "ACTIVITY_TYPE");
  return (
    <section aria-label="Record something now" className="rounded-xl border-2 border-brand bg-next-bg px-4 py-3.5">
      <h2 className="text-[15px] font-semibold text-ink">Record something now</h2>
      <p className="mb-2.5 text-xs text-brand-dark">
        {logReason ?? "Logged here, it's linked to this account. Pick an initiative in the drawer to link it there too."}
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
              className="inline-flex h-10 items-center justify-center gap-1.5 truncate rounded-lg border border-brand-border bg-surface px-2 text-sm font-semibold text-brand-dark hover:bg-brand-wash disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Icon className="size-4 flex-none" aria-hidden />
              <span className="truncate">{t.label}</span>
            </button>
          );
        })}
      </div>
      <button
        type="button"
        onClick={onTask}
        className="mt-2 inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-brand text-sm font-semibold text-white hover:bg-brand-hover"
      >
        <Plus className="size-4" aria-hidden /> Add task
      </button>
    </section>
  );
}

function Details({ a }: { a: Account }) {
  return (
    <Panel title="Account details">
      <InfoList
        rows={[
          ["HQ", a.hq],
          ["Currency", a.currency],
          ["Phone", a.phone],
          ["Parent account", a.parent_account_id ? <Link key="p" href={`/accounts/${a.parent_account_id}`} className="text-link hover:underline">{a.parent_account_name}</Link> : "None"],
          ["Website", a.website],
          ["Billing address", a.billing_address],
          [
            "Last interaction",
            // Decision D6 / A9: derived from activities; the screen says what counts.
            <span key="li" title="Customer interactions dated today or earlier; internal meetings and planned activities don't count">
              {a.last_interaction_date ? formatDayMonYear(a.last_interaction_date) : "None logged"}
              <span className="block text-xs font-normal text-ink-muted">From logged activities; internal meetings don&apos;t count</span>
            </span>,
          ],
          ["Description", a.description],
        ]}
      />
    </Panel>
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
        <div className="flex flex-col gap-2 text-[13px] tabular-nums">
          {rows.map((r) => {
            const current = r.fy === a.current_fy;
            return (
              <div key={r.fy} className="grid grid-cols-[64px_minmax(0,1fr)_72px] items-center gap-2">
                <span>{r.fy}</span>
                <span className="h-2 rounded bg-line-soft" aria-hidden>
                  <span className={cn("block h-full rounded", current ? "bg-brand" : "bg-stage-progress")} style={{ width: `${Math.max((r.value / max) * 100, 2)}%` }} />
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
    <aside aria-label="Account summary" className="flex min-w-0 flex-col gap-3.5">
      <RecordNow logReason={logReason} onLog={onLog} onTask={onTask} />
      <Details a={account} />
      <OrderValueByYear a={account} />
    </aside>
  );
}
