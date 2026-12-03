"use client";

import { useRouter } from "next/navigation";

import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import type { UrlFilter } from "@/hooks/use-url-filter";
import { usePerformanceClosed } from "@/lib/api/analytics";
import { formatDayMonYear } from "@/lib/format-date";
import { formatMoney } from "@/lib/money";
import { DrillEmpty, DrillKpis, DrillRow, DrillShell } from "../shared/drill-shell";
import type { PerfDrill } from "./types";

const LIMIT = 200;

/** Sales performance drill-down: the closed deals behind the selected mark, largest first. */
export function PerfDrillPanel({ drill, filter, onClose }: { drill: PerfDrill | null; filter: UrlFilter; onClose: () => void }) {
  const router = useRouter();
  const q = usePerformanceClosed(
    { ...filter, ...drill?.filter },
    { outcome: drill?.outcome, loss_reason_id: drill?.lossReasonId, sort: "value", skip: 0, limit: LIMIT },
    Boolean(drill),
  );
  const rows = q.data?.items ?? [];
  const won = rows.filter((r) => r.outcome === "won");
  const lost = rows.filter((r) => r.outcome === "lost");
  const sum = (xs: typeof rows) => formatMoney(xs.reduce((s, r) => s + r.value, 0));

  return (
    <DrillShell
      open={Boolean(drill)}
      onClose={onClose}
      kind={drill?.kind ?? ""}
      title={drill?.title ?? ""}
      sub={
        q.data ? (
          <>
            {won.length} won · {sum(won)}
            {lost.length ? ` · ${lost.length} lost · ${sum(lost)}` : ""}
          </>
        ) : (
          "Loading…"
        )
      }
      extra={drill?.kpis ? <DrillKpis items={drill.kpis} /> : null}
      listHref={drill?.href ?? {}}
      listCount={q.data?.total ?? 0}
    >
      {q.isLoading ? (
        <LoadingState />
      ) : q.isError ? (
        <QueryErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : rows.length === 0 ? (
        <DrillEmpty title="Nothing closed">No closed deals match this selection.</DrillEmpty>
      ) : (
        rows.map((o) => (
          <DrillRow
            key={o.id}
            onOpen={() => router.push(`/opportunities/${o.id}`)}
            title={o.name}
            value={formatMoney(o.value)}
            left={
              <>
                <small>
                  {o.code} · {o.account_name}
                </small>
                <small>
                  {o.owner_name}
                  {o.manager_name ? ` · ${o.manager_name}` : ""}
                </small>
              </>
            }
            right={
              <>
                <small>{o.outcome === "won" ? "Won" : `Lost · ${o.loss_reason ?? "no reason"}`}</small>
                <small>{o.actual_close_date ? formatDayMonYear(o.actual_close_date) : "—"}</small>
              </>
            }
          />
        ))
      )}
      {q.data && q.data.total > rows.length ? (
        <p className="px-6 py-3 text-xs text-ink-muted">
          Showing the {rows.length} largest of {q.data.total}. Open them all in Sales opportunities.
        </p>
      ) : null}
    </DrillShell>
  );
}
