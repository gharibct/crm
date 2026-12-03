"use client";

import { plural } from "@/components/shared/glass-kit";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { useActivitySummary, type ActivityWho } from "@/lib/api/engagement";
import { cn } from "@/lib/utils";

// The four summary tiles on the Activities page (UX blue-glass redesign `.sm4`; review A8). All figures come from
// /activities/summary for the chosen Mine / My team / Everyone; the other filters don't apply, since each tile
// has its own window.

export function ActivitySummaryTiles({ who }: { who: ActivityWho }) {
  const summary = useActivitySummary(who);
  if (summary.isError) return <QueryErrorState error={summary.error} onRetry={() => summary.refetch()} />;
  const s = summary.data;
  const quietNames = s
    ? s.quiet_account_names.join(", ") + (s.quiet_accounts > s.quiet_account_names.length ? ` + ${s.quiet_accounts - s.quiet_account_names.length} more` : "")
    : "";
  return (
    <div className="grid grid-cols-2 gap-4 xl:grid-cols-4" aria-busy={summary.isLoading || undefined}>
      <Tile label="This week" value={s?.this_week} sub={s ? `activities logged · ${plural(s.this_week_accounts, "account")}` : ""} />
      <Tile label="Last 30 days" value={s?.last_30_days} sub={s ? `activities across ${plural(s.last_30_days_accounts, "account")}` : ""} />
      <Tile
        label="Accounts idle 30+ days"
        value={s?.quiet_accounts}
        sub={s ? (s.quiet_accounts ? quietNames : "All contacted recently") : ""}
        warn={!!s?.quiet_accounts}
      />
      <Tile label="Follow-ups created" value={s?.follow_ups_created} sub="From the last 30 days" />
    </div>
  );
}

function Tile({ label, value, sub, warn = false }: { label: string; value: number | undefined; sub: string; warn?: boolean }) {
  return (
    <div
      className={cn(
        "row-span-3 grid min-w-0 grid-rows-subgrid content-start gap-y-0 rounded-card border p-5 shadow-card sm:p-6",
        warn ? "border-warning-border bg-warning-soft" : "border-glass-line bg-glass-card backdrop-blur-[var(--blur-card)]",
      )}
    >
      <small className="block text-xs text-ink-muted">{label}</small>
      <b className={cn("mt-1.5 mb-1 block text-3xl leading-[1.05] font-normal tracking-[-.03em] tabular-nums", warn ? "text-warning" : "text-ink")}>
        {value ?? "…"}
      </b>
      <span className="block text-xs text-ink-muted">
        {sub || " "}
      </span>
    </div>
  );
}
