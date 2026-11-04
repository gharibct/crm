"use client";

import { QueryErrorState } from "@/components/shared/query-error-state";
import { useActivitySummary, type ActivityWho } from "@/lib/api/engagement";
import { cn } from "@/lib/utils";

// Review A8: the signal row on the Activities page. All figures come from
// /activities/summary for the chosen Mine / My teams / Everyone; the other filters don't
// apply, since each tile has its own window.

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function ActivitySummaryTiles({ who }: { who: ActivityWho }) {
  const summary = useActivitySummary(who);
  if (summary.isError) return <QueryErrorState error={summary.error} onRetry={() => summary.refetch()} />;
  const s = summary.data;
  const quietNames = s ? s.quiet_account_names.join(", ") + (s.quiet_accounts > s.quiet_account_names.length ? ` + ${s.quiet_accounts - s.quiet_account_names.length} more` : "") : "";
  return (
    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4" aria-busy={summary.isLoading || undefined}>
      <Tile label="This week" value={s?.this_week} sub={s ? `activities logged · ${plural(s.this_week_accounts, "account")}` : ""} />
      <Tile label="Last 30 days" value={s?.last_30_days} sub={s ? `activities across ${plural(s.last_30_days_accounts, "account")}` : ""} />
      <Tile
        label="Accounts with no interaction in 30 days"
        value={s?.quiet_accounts}
        sub={s ? (s.quiet_accounts ? quietNames : "Every account was contacted recently") : ""}
        warn={!!s?.quiet_accounts}
      />
      <Tile label="Follow-ups created" value={s?.follow_ups_created} sub="tasks from activities in the last 30 days" />
    </div>
  );
}

function Tile({ label, value, sub, warn = false }: { label: string; value: number | undefined; sub: string; warn?: boolean }) {
  return (
    <div className={cn("rounded-xl border px-3.5 py-3", warn ? "border-warning-border bg-warning-wash" : "border-line bg-surface")}>
      <div className="text-xs font-semibold tracking-wide text-ink-muted uppercase">{label}</div>
      <div className={cn("text-[22px] font-bold tabular-nums", warn ? "text-warning-strong" : "text-ink")}>{value ?? "–"}</div>
      <div className="truncate text-xs text-ink-muted" title={sub}>{sub || " "}</div>
    </div>
  );
}
