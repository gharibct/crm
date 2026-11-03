import Link from "next/link";

import { EmptyState } from "@/components/forms/empty-state";
import type { DealRow } from "@/lib/api/analytics";
import { formatMoney } from "@/lib/money";
import { Panel } from "../shared/parts";

// Mirrors backend analytics.STALE_STAGE_DAYS.
export const STALE_STAGE_DAYS = 30;

const PILL =
  "inline-block rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap";

export function AttentionFlags({ row }: { row: DealRow }) {
  return (
    <span className="flex flex-wrap gap-1.5">
      {row.overdue_days !== null ? (
        <span className={`${PILL} bg-danger-soft text-danger`}>
          Close date passed
        </span>
      ) : null}
      {row.days_in_stage > STALE_STAGE_DAYS ? (
        <span className={`${PILL} bg-warning-soft text-warning`}>
          {row.days_in_stage} days in stage
        </span>
      ) : null}
    </span>
  );
}

/** The largest open opportunities that are past their expected close or stale in their stage. */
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
      subtitle={`Past expected close date, or more than ${STALE_STAGE_DAYS} days in the current stage`}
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
