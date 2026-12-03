"use client";

import Link from "next/link";

import { StatusBadge } from "@/components/forms/status-badge";
import { StageBadge } from "@/components/shared/page-shell";
import { LEAD_STATUS_LABELS, type Lead } from "@/lib/api/leads";
import { formatMoney } from "@/lib/money";

/** Compact lead rows for record pages (Account 360, contact): name, code, stage or outcome, owner, indicative value. */
export function LeadMiniList({ items, showAccount = false }: { items: Lead[]; showAccount?: boolean }) {
  return (
    <ul className="flex flex-col">
      {items.map((x) => (
        <li key={x.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line py-2.5 first:border-t-0 first:pt-0">
          <span className="min-w-0 flex-1">
            <Link href={`/leads/${x.id}`} className="block truncate text-sm font-medium text-ink hover:text-link hover:underline" title={x.name}>
              {x.name}
            </Link>
            <span className="block truncate text-xs text-ink-muted">
              {x.code}
              {showAccount ? ` · ${x.account_name}` : ""}
            </span>
          </span>
          {x.status === "open" ? <StageBadge name={x.sub_stage_name} color={x.stage_color} /> : <StatusBadge value={LEAD_STATUS_LABELS[x.status]} />}
          {x.status === "converted" && x.converted_opportunity_id ? (
            <Link href={`/opportunities/${x.converted_opportunity_id}`} className="text-xs font-medium text-link hover:underline">
              → {x.converted_opportunity_code}
            </Link>
          ) : null}
          <span className="text-xs text-ink-muted">{x.owner_name}</span>
          <span className="w-24 text-right text-xs text-ink-body tabular-nums">{x.indicative_value_usd ? formatMoney(x.indicative_value_usd) : "—"}</span>
        </li>
      ))}
    </ul>
  );
}
