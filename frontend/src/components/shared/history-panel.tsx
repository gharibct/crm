"use client";

import { History } from "lucide-react";

import { EmptyState } from "@/components/forms/empty-state";
import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { useRecordHistory } from "@/lib/api/history";
import { formatDayMonYear } from "@/lib/format-date";

const FIELD_LABELS: Record<string, string> = {
  owner_id: "Owner", account_status: "Account Status", sales_team_id: "Sales Team", probability: "Probability",
  estimated_value: "Estimated Value", estimated_value_usd: "Estimated Value (USD)", indicative_value_usd: "Indicative Value (USD)",
  line_items_usd: "Line values (USD)", provisional_value: "Provisional Value", main_status: "Main Status",
  sub_stage_id: "Sub-Stage", assignee_id: "Assigned To", status: "Status", target_value: "Target Value",
  head_id: "Head", manager_id: "Team Manager", is_strategic: "Strategic Account", on_hold: "On Hold",
};

function show(v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

function label(field: string): string {
  return FIELD_LABELS[field] ?? field.replace(/_id$/, "").replaceAll("_", " ").replace(/^\w/, (c) => c.toUpperCase());
}

/** Audit & History: previous / new values, who and when, for one record. Ids are
 *  shown as stored; the record's own screens show their current names. */
export function HistoryPanel({ entityType, entityId, admin = false }: { entityType: string; entityId: string; admin?: boolean }) {
  const history = useRecordHistory(entityType, entityId, admin);
  if (history.isLoading) return <LoadingState label="Loading history…" />;
  if (history.isError) return <QueryErrorState error={history.error} onRetry={() => history.refetch()} />;
  const rows = history.data ?? [];
  if (rows.length === 0) return <EmptyState>No changes recorded yet.</EmptyState>;
  return (
    <ol className="space-y-3">
      {rows.map((h) => (
        <li key={h.id} className="rounded-lg border border-line bg-surface p-3 text-sm">
          <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
            <History className="size-3.5" />
            <span className="font-semibold text-ink-body">{h.action.split(".").pop()?.replaceAll("_", " ")}</span>
            <span>by {h.user_name}</span>
            <span>· {formatDayMonYear(h.created_at)} {new Date(h.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
          </div>
          {Object.keys(h.changes).length ? (
            <ul className="mt-2 space-y-1">
              {Object.entries(h.changes).map(([field, [before, after]]) => (
                <li key={field} className="text-ink-body">
                  <span className="font-medium">{label(field)}:</span>{" "}
                  <span className="text-ink-muted line-through">{show(before)}</span> → <span>{show(after)}</span>
                </li>
              ))}
            </ul>
          ) : null}
          {Object.entries(h.details)
            .filter(([, v]) => v !== null && v !== undefined && v !== "")
            .map(([k, v]) => (
              <p key={k} className="mt-1 text-xs text-ink-muted">
                {label(k)}: {show(v)}
              </p>
            ))}
        </li>
      ))}
    </ol>
  );
}
