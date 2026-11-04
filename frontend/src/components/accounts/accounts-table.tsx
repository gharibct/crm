"use client";

import Link from "next/link";
import { Pencil, Plus } from "lucide-react";

import { GatedButton } from "@/components/forms/gated-button";
import { StatusBadge } from "@/components/forms/status-badge";
import { attentionFlag, type Account, type AccountSummary } from "@/lib/api/accounts";
import { formatDayMonYear } from "@/lib/format-date";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

// Review items 1-6 (design-ideas/customers/Main.dc.html): one lifecycle pill, status only when
// it isn't Approved, one flag line per attention reason, last interaction as "N days ago", and
// Log activity / New initiative on every row.

/** Under the lifecycle pill: the account status when it isn't Approved, else engagement. */
function statusNote(a: Account): string {
  if (a.account_status === "Fresh") return "Fresh · not approved";
  if (a.account_status === "Inactive") return "Inactive";
  return a.engagement_status;
}

function LastInteraction({ a }: { a: Account }) {
  if (!a.last_interaction_date) {
    return (
      <>
        <span className="font-semibold text-ink-muted">Never</span>
        <div className="text-xs text-ink-muted">No activities logged</div>
      </>
    );
  }
  const stale = a.attention_reasons.includes("no_recent_interaction");
  const days = a.days_since_interaction;
  return (
    <>
      <span className={cn("font-semibold", stale ? "text-status-lost-fg" : "text-ink")}>
        {days === 0 ? "Today" : days === 1 ? "Yesterday" : `${days} days ago`}
      </span>
      <div className="text-xs text-ink-muted">{formatDayMonYear(a.last_interaction_date)}</div>
    </>
  );
}

export function AccountsTable({
  accounts,
  summary,
  canSell,
  onLogActivity,
  onNewInitiative,
}: {
  accounts: Account[];
  summary: AccountSummary | undefined;
  canSell: boolean;
  onLogActivity: (a: Account) => void;
  onNewInitiative: (a: Account) => void;
}) {
  return (
    <div className="overflow-x-auto rounded-lg border border-table-border bg-surface">
      <table className="w-full min-w-[1040px] text-sm">
        <thead>
          <tr className="border-b border-table-head-border bg-table-head-bg text-left text-xs font-bold tracking-wide text-table-head-fg uppercase">
            <th className="px-3 py-3 pl-4">Account</th>
            <th className="px-3 py-3">Lifecycle</th>
            <th className="px-3 py-3">Owner</th>
            <th className="px-3 py-3 text-right">Open pipeline</th>
            <th className="px-3 py-3 text-right">Customer value</th>
            <th className="px-3 py-3">Last interaction</th>
            <th className="px-3 py-3 pr-4 text-right">Quick actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-table-divider">
          {accounts.map((a) => {
            // Activities and initiatives only take Approved accounts (backend ACCOUNT_NOT_APPROVED).
            const notApproved = a.account_status === "Approved" ? null : `${a.account_status} accounts can't be used until they are Approved`;
            return (
              <tr key={a.id} className="align-top hover:bg-table-row-hover">
                <td className="min-w-[260px] px-3 py-2.5 pl-4">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Link href={`/accounts/${a.id}`} className="font-semibold text-ink hover:text-link hover:underline">{a.name}</Link>
                    {a.is_strategic ? (
                      <span className="rounded-full bg-status-opportunity-bg px-1.5 text-[11px] font-bold text-status-opportunity-fg">Strategic</span>
                    ) : null}
                  </div>
                  <div className="text-xs text-ink-muted">
                    <span className="font-mono text-[11px]">{a.code}</span>
                    {" · "}
                    {[a.account_type, a.vertical_name || "Vertical not set", a.geography_name].filter(Boolean).join(" · ")}
                  </div>
                  {a.attention_reasons.length ? (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {a.attention_reasons.map((r) => (
                        <span
                          key={r}
                          className={cn(
                            "rounded-full px-2 py-px text-xs font-semibold",
                            r === "no_recent_interaction" ? "bg-status-lost-bg text-status-lost-fg" : "bg-warning-soft text-warning"
                          )}
                        >
                          {attentionFlag(r, a)}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </td>
                <td className="px-3 py-2.5">
                  <StatusBadge value={a.lifecycle_status} />
                  <div className="mt-0.5 text-xs text-ink-muted">{statusNote(a)}</div>
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap">{a.owner_name}</td>
                <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{formatMoney(a.open_pipeline)}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{formatMoney(a.customer_value)}</td>
                <td className="px-3 py-2.5 whitespace-nowrap tabular-nums"><LastInteraction a={a} /></td>
                <td className="px-3 py-2.5 pr-4 text-right whitespace-nowrap">
                  <div className="inline-flex gap-1">
                    <GatedButton
                      variant="outline"
                      size="icon-sm"
                      reason={notApproved}
                      onClick={() => onLogActivity(a)}
                      aria-label={`Log activity for ${a.name}`}
                      title="Log activity"
                    >
                      <Pencil className="size-3.5" />
                    </GatedButton>
                    <GatedButton
                      variant="outline"
                      size="icon-sm"
                      reason={notApproved ?? (canSell ? null : "Only sales roles create Sales Initiatives")}
                      onClick={() => onNewInitiative(a)}
                      aria-label={`New initiative for ${a.name}`}
                      title="New initiative"
                    >
                      <Plus className="size-4" />
                    </GatedButton>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
        {summary ? (
          <tfoot>
            <tr className="border-t-2 border-table-head-border bg-table-head-bg font-semibold">
              <td className="px-3 py-2.5 pl-4" colSpan={3}>{summary.count} {summary.count === 1 ? "account" : "accounts"}</td>
              <td className="px-3 py-2.5 text-right font-bold tabular-nums">{formatMoney(summary.open_pipeline)}</td>
              <td className="px-3 py-2.5 text-right font-bold tabular-nums">{formatMoney(summary.customer_value)}</td>
              <td colSpan={2} />
            </tr>
          </tfoot>
        ) : null}
      </table>
    </div>
  );
}
