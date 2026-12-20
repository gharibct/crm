"use client";

import { ExportButton } from "@/components/forms/export-button";
import { EmptyState } from "@/components/forms/empty-state";
import { SortTh, TD } from "@/components/shared/glass-kit";
import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { useOpportunityChanges, type OpportunityChange } from "@/lib/api/opportunities";
import { formatDateTime, formatDayMonYear } from "@/lib/format-date";
import { formatMoney } from "@/lib/money";

// Changes to the expected close date and to line values (decision 2026-12-18, docs/REQUIREMENTS.md "Change
// history"): what changed, when, by whom and why, newest first. Written by the API when a screen saves such a change
// (the reason comes from the confirmation popup); nothing is worked out here.

const what = (c: OpportunityChange) => (c.field === "expected_close_date" ? "Expected close date" : `Line ${c.line_number} value`);

export function OpportunityChangeHistory({ id, currency }: { id: string; currency: string }) {
  const changes = useOpportunityChanges(id);
  const show = (c: OpportunityChange, v: string | null) =>
    v === null ? "Not set" : c.field === "expected_close_date" ? formatDayMonYear(v) : formatMoney(Number(v), currency, false);
  const rows = changes.data ?? [];
  return (
    <section aria-label="Changes to date and value" className="rounded-card border border-glass-line bg-glass-card p-5 shadow-card backdrop-blur-[var(--blur-card)] sm:p-6">
      <div className="mb-4 flex flex-wrap items-start gap-3">
        <div className="min-w-0">
          <h2 className="text-md font-semibold text-ink">Changes to date and value</h2>
          <p className="mt-1 text-xs text-ink-muted">Every change of the expected close date or of a line&apos;s value, with who changed it and why</p>
        </div>
        {rows.length ? (
          <div className="ml-auto">
            <ExportButton
              size="sm"
              title="Opportunity changes"
              columns={[
                { header: "Date of change", value: (c: OpportunityChange) => c.changed_at },
                { header: "What changed", value: (c) => what(c) },
                { header: "From", value: (c) => show(c, c.old_value) },
                { header: "To", value: (c) => show(c, c.new_value) },
                { header: "Reason", value: (c) => c.reason },
                { header: "Changed by", value: (c) => c.changed_by_name },
              ]}
              rows={() => rows}
            />
          </div>
        ) : null}
      </div>
      {changes.isLoading ? (
        <LoadingState />
      ) : changes.isError ? (
        <QueryErrorState error={changes.error} onRetry={() => changes.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState>No changes yet. A new expected close date or line value is recorded here, with the reason.</EmptyState>
      ) : (
        <div className="-mx-5 overflow-x-auto sm:-mx-6">
          <table className="w-full min-w-[760px] table-fixed border-collapse text-sm">
            <colgroup>
              <col className="w-[15%]" />
              <col className="w-[17%]" />
              <col className="w-[13%]" />
              <col className="w-[13%]" />
              <col className="w-[27%]" />
              <col className="w-[15%]" />
            </colgroup>
            <thead className="border-b border-line">
              <tr>
                <SortTh label="Date of change" />
                <SortTh label="What changed" />
                <SortTh label="From" right />
                <SortTh label="To" right />
                <SortTh label="Reason" />
                <SortTh label="Changed by" />
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id} className="last:[&>td]:border-b-0">
                  <td className={`${TD} tabular-nums`}>{formatDateTime(c.changed_at)}</td>
                  <td className={`${TD} font-medium text-ink`}>{what(c)}</td>
                  <td className={`${TD} text-right tabular-nums text-ink-muted`}>{show(c, c.old_value)}</td>
                  <td className={`${TD} text-right font-medium tabular-nums text-ink`}>{show(c, c.new_value)}</td>
                  <td className={TD} title={c.reason ?? undefined}>
                    <span className="line-clamp-2 [overflow-wrap:anywhere]">{c.reason || <span className="text-ink-muted">—</span>}</span>
                  </td>
                  <td className={`${TD} truncate`}>{c.changed_by_name || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
