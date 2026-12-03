"use client";

import Link from "next/link";
import { Pencil, Plus } from "lucide-react";

import { GatedButton } from "@/components/forms/gated-button";
import { Person, SortTh, TD } from "@/components/shared/glass-kit";
import { attentionFlag, type Account, type AccountSort, type LifecycleStatus } from "@/lib/api/accounts";
import { formatDayMonYear } from "@/lib/format-date";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

// Accounts table (UX blue-glass redesign, accounts.html): seven fixed columns, 64px two-line rows, sorting on
// four headers (each sorts one way, as in the design). Quick actions are Edit and New opportunity.

/** Header key -> list sort and its one direction. Last interaction: most recent first. */
export const ACCOUNT_LIST_SORTS = {
  name: { sort: "name", dir: "asc" },
  open_pipeline: { sort: "open_pipeline", dir: "desc" },
  customer_value: { sort: "customer_value", dir: "desc" },
  last_interaction: { sort: "last_interaction", dir: "desc" },
} as const satisfies Partial<Record<AccountSort, { sort: AccountSort; dir: "asc" | "desc" }>>;
type ListSortKey = keyof typeof ACCOUNT_LIST_SORTS;

const TAG = "inline-flex h-5 flex-none items-center rounded-badge px-[7px] text-2xs font-semibold tracking-[.01em] whitespace-nowrap";
const LIFECYCLE_TAG: Record<LifecycleStatus, string> = {
  Customer: "bg-success-soft text-success",
  Prospect: "bg-status-prospect-bg text-status-prospect-fg",
  Lead: "bg-status-lead-bg text-status-lead-fg",
  Opportunity: "bg-status-opportunity-bg text-status-opportunity-fg",
};

/** Under the lifecycle tag: the account status when it isn't Approved, else engagement. */
function statusNote(a: Account): string {
  if (a.account_status === "Fresh") return "Fresh · not sent for approval";
  if (a.account_status === "Pending Approval") return "Waiting for approval";
  if (a.account_status === "Sent Back") return "Sent back for rework";
  if (a.account_status === "Inactive") return "Inactive";
  return a.engagement_status;
}

function LastInteraction({ a }: { a: Account }) {
  if (!a.last_interaction_date) {
    return (
      <>
        <div className="text-ink-muted">Never</div>
        <div className="mt-0.5 text-xs text-ink-muted">No activities logged</div>
      </>
    );
  }
  // Red follows the backend's quiet-account rule (attention reason), not a threshold of our own.
  const stale = a.attention_reasons.includes("no_recent_interaction");
  const days = a.days_since_interaction;
  return (
    <>
      <div className={cn(stale ? "text-danger" : "text-ink-body")}>
        {days === 0 ? "Today" : days === 1 ? "Yesterday" : `${days} days ago`}
      </div>
      <div className="mt-0.5 text-xs text-ink-muted">{formatDayMonYear(a.last_interaction_date)}</div>
    </>
  );
}

export function AccountsTable({
  accounts,
  sort,
  dir,
  onSort,
  canSell,
  onEdit,
  onNewOpportunity,
}: {
  accounts: Account[];
  sort: AccountSort;
  dir: "asc" | "desc";
  onSort: (sort: AccountSort, dir: "asc" | "desc") => void;
  canSell: boolean;
  onEdit: (a: Account) => void;
  onNewOpportunity: (a: Account) => void;
}) {
  const th = (label: string, key: ListSortKey, extra: { right?: boolean; tip?: string } = {}) => {
    const s = ACCOUNT_LIST_SORTS[key];
    return (
      <SortTh
        label={label}
        active={sort === s.sort && dir === s.dir}
        dir={s.dir}
        onSort={() => onSort(s.sort, s.dir)}
        right={extra.right}
        tip={extra.tip}
      />
    );
  };

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[940px] table-fixed border-collapse text-sm">
        <colgroup>
          <col className="w-[30%]" />
          <col className="w-[10%]" />
          <col className="w-[16%]" />
          <col className="w-[11%]" />
          <col className="w-[11%]" />
          <col className="w-[12%]" />
          <col className="w-[10%]" />
        </colgroup>
        <thead className="border-b border-line">
          <tr>
            {th("Account", "name")}
            <SortTh label="Lifecycle" />
            <SortTh label="Owner" />
            {th("Open pipeline", "open_pipeline", { right: true })}
            {th("Customer value", "customer_value", {
              right: true,
              tip: "Confirmed orders only. A won deal whose order is still a draft is flagged on the row instead.",
            })}
            {th("Last interaction", "last_interaction")}
            <SortTh label="Quick actions" right />
          </tr>
        </thead>
        <tbody>
          {accounts.map((a) => {
            // Activities and opportunities only take Approved accounts (backend ACCOUNT_NOT_APPROVED).
            const notApproved = a.account_status === "Approved" ? null : `${a.account_status} accounts can't be used until they are Approved`;
            return (
              <tr key={a.id} className="last:[&>td]:border-b-0 hover:[&>td]:bg-brand-wash/70">
                <td className={cn(TD, "h-16 py-2.5")}>
                  <div className="flex min-w-0 items-center gap-2">
                    <Link href={`/accounts/${a.id}`} className="truncate font-medium text-ink hover:text-link hover:underline" title={a.name}>
                      {a.name}
                    </Link>
                    {a.is_strategic ? <span className={cn(TAG, "bg-status-opportunity-bg text-status-opportunity-fg")}>Strategic</span> : null}
                  </div>
                  <div className="mt-0.5 truncate text-xs text-ink-muted">
                    {[a.code, a.account_type, a.vertical_name || "Vertical not set", a.geography_name].filter(Boolean).join(" · ")}
                  </div>
                  {a.attention_reasons.length ? (
                    <div className="mt-1 flex min-w-0 flex-wrap gap-1">
                      {a.attention_reasons.map((r) => {
                        const text = attentionFlag(r, a);
                        return (
                          <span key={r} title={text} className={cn(TAG, "max-w-full truncate bg-warning-soft text-warning")}>
                            <span className="truncate">{text}</span>
                          </span>
                        );
                      })}
                    </div>
                  ) : null}
                </td>
                <td className={cn(TD, "h-16 py-2.5")}>
                  <span className={cn(TAG, LIFECYCLE_TAG[a.lifecycle_status])}>{a.lifecycle_status}</span>
                  <div className="mt-0.5 truncate text-xs text-ink-muted">{statusNote(a)}</div>
                </td>
                <td className={cn(TD, "h-16 py-2.5")}>
                  <Person name={a.owner_name} />
                </td>
                <td className={cn(TD, "h-16 py-2.5 text-right tabular-nums")}>
                  <div className="font-semibold text-ink">{formatMoney(a.open_pipeline)}</div>
                  {a.open_opportunity_count ? <div className="mt-0.5 text-xs text-ink-muted">{a.open_opportunity_count} open</div> : null}
                </td>
                <td className={cn(TD, "h-16 py-2.5 text-right tabular-nums text-ink-body")}>{formatMoney(a.customer_value)}</td>
                <td className={cn(TD, "h-16 py-2.5 tabular-nums")}>
                  <LastInteraction a={a} />
                </td>
                <td className={cn(TD, "h-16 py-2.5")}>
                  <div className="flex justify-end gap-1.5">
                    <GatedButton
                      variant="outline"
                      size="icon"
                      reason={a.can_edit ? null : "Only the owner, their manager or sales leadership can edit this account"}
                      onClick={() => onEdit(a)}
                      aria-label={`Edit ${a.name}`}
                      title="Edit account"
                    >
                      <Pencil className="size-4" />
                    </GatedButton>
                    <GatedButton
                      variant="outline"
                      size="icon"
                      reason={notApproved ?? (canSell ? null : "Only sales roles create Opportunities")}
                      onClick={() => onNewOpportunity(a)}
                      aria-label={`New opportunity for ${a.name}`}
                      title="New opportunity"
                    >
                      <Plus className="size-4" />
                    </GatedButton>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
