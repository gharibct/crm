import Link from "next/link";

import { EmptyState } from "@/components/forms/empty-state";
import type { AttentionFlag, DealRow } from "@/lib/api/analytics";
import { formatMoney } from "@/lib/money";
import { Panel } from "../shared/parts";

// Mirror backend initiatives.STALE_STAGE_DAYS / LONG_OPEN_DAYS (wording only; the server sets the flags).
export const STALE_STAGE_DAYS = 30;
export const LONG_OPEN_DAYS = 90;

const PILL =
  "inline-block rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap";

function flagPill(flag: AttentionFlag, row: DealRow): [string, string] {
  switch (flag) {
    case "no_next_step":
      return ["No next step", "bg-warning-wash text-attention-fg"];
    case "past_close":
      return ["Close date passed", "bg-danger-soft text-danger"];
    case "stale_stage":
      return [
        `${row.days_in_stage} days in ${row.funnel_code ?? "stage"}`,
        "bg-warning-soft text-warning",
      ];
    case "long_open":
      return [`Open ${row.days_open} days`, "bg-slate-100 text-slate-700"];
  }
}

export function AttentionFlags({ row }: { row: DealRow }) {
  return (
    <span className="flex flex-wrap gap-1.5">
      {row.attention_flags.map((flag) => {
        const [label, tone] = flagPill(flag, row);
        return (
          <span key={flag} className={`${PILL} ${tone}`}>
            {label}
          </span>
        );
      })}
    </span>
  );
}

/** The largest open opportunities needing attention: no next step, past their expected close, stale in
 *  their stage or open too long (the Sales Initiative list's "Need attention" uses the same rule). */
export function AttentionCard({
  rows,
  count,
  onViewAll,
}: {
  rows: DealRow[];
  count: number;
  onViewAll: () => void;
}) {
  return (
    <Panel
      aria-label="Needs attention"
      title={
        <>
          Needs attention
          <span className="ml-1.5 rounded-full bg-danger-soft px-2 py-0.5 text-[13px] font-semibold text-danger tabular-nums">
            {count}
          </span>
        </>
      }
      subtitle={`No next step, close date passed, more than ${STALE_STAGE_DAYS} days in stage or open more than ${LONG_OPEN_DAYS} days`}
      actions={
        count ? (
          <button
            type="button"
            onClick={onViewAll}
            className="text-[13px] font-semibold text-link hover:underline"
          >
            View all in list
          </button>
        ) : null
      }
    >
      {rows.length ? (
        <ul className="flex flex-col">
          {rows.map((r) => (
            <li
              key={r.id}
              className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 border-t border-line py-2.5"
            >
              <Link
                href={`/initiatives/${r.id}`}
                className="truncate font-semibold text-link hover:underline"
              >
                {r.name}
              </Link>
              <span className="text-right font-semibold text-ink tabular-nums">
                {formatMoney(r.value)}
              </span>
              <AttentionFlags row={r} />
              <span className="text-right text-xs text-ink-muted">
                {r.owner_name}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState>Nothing needs attention.</EmptyState>
      )}
    </Panel>
  );
}
