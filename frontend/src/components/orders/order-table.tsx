"use client";

import * as React from "react";

import { StatusBadge } from "@/components/forms/status-badge";
import { todayIso } from "@/lib/api/config";
import type { Order } from "@/lib/api/orders";
import type { ExportColumn } from "@/lib/export";
import { formatDayMonYear } from "@/lib/format-date";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

// Order register table (design-ideas/customers/Orders.dc.html, REVIEW items 30, 31, 34): Owner, the
// PO ("Waiting for PO" while Draft), a future order date flagged, order value with its USD value, and
// "vs won value" as a percentage. `footer` is the totals row.

/** "Same", "−5.0%" or "—" against the opportunity's won value, plus a plain-words tooltip. */
export function vsWon(o: Order): { label: string; title: string; off: boolean } {
  if (o.won_value == null) return { label: "—", title: "Not linked to a won opportunity", off: false };
  if (o.currency !== o.won_currency) return { label: "—", title: `Won at ${formatMoney(o.won_value, o.won_currency)}; the order is in ${o.currency}`, off: false };
  const gap = o.order_value - o.won_value;
  if (Math.abs(gap) < 0.005) return { label: "Same", title: `Won at ${formatMoney(o.won_value, o.won_currency)}`, off: false };
  const pct = o.won_value ? `${gap > 0 ? "+" : "−"}${Math.abs((gap / o.won_value) * 100).toFixed(1)}%` : "—";
  const reason = o.variance_reason ? ` Reason: ${o.variance_reason}` : "";
  return { label: pct, title: `${gap > 0 ? "+" : "−"}${formatMoney(Math.abs(gap), o.currency)} against ${formatMoney(o.won_value, o.won_currency)} won.${reason}`, off: true };
}

export const ORDER_EXPORT_COLUMNS: ExportColumn<Order>[] = [
  { header: "Order", value: (o) => o.code },
  { header: "Account", value: (o) => o.account_name },
  { header: "Opportunity ID", value: (o) => o.opportunity_code },
  { header: "Opportunity", value: (o) => o.opportunity_name },
  { header: "Owner", value: (o) => o.salesperson_name },
  { header: "PO", value: (o) => o.customer_reference },
  { header: "Order date", value: (o) => o.order_date },
  { header: "Currency", value: (o) => o.currency },
  { header: "Order value", value: (o) => o.order_value, money: true },
  { header: "Order value (USD)", value: (o) => o.order_value_usd, money: true },
  { header: "vs won value", value: (o) => vsWon(o).label },
  { header: "Status", value: (o) => o.status },
  { header: "Type", value: (o) => o.order_type },
];

export const isFutureDate = (iso: string | null | undefined) => !!iso && iso > todayIso();

const TH = "px-3 py-2.5 font-semibold";

export function OrderTable({ items, onOpen, footer }: { items: Order[]; onOpen: (o: Order) => void; footer?: React.ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1060px] text-sm">
        <thead>
          <tr className="text-left">
            <th className={cn(TH, "pl-4")}>Order</th>
            <th className={TH}>Account · Opportunity</th>
            <th className={TH}>Owner</th>
            <th className={TH}>PO</th>
            <th className={TH}>Order date</th>
            <th className={cn(TH, "text-right")}>Order value</th>
            <th className={cn(TH, "text-right")}>vs won value</th>
            <th className={cn(TH, "pr-4")}>Status</th>
          </tr>
        </thead>
        <tbody>
          {items.map((o) => {
            const v = vsWon(o);
            return (
              <tr key={o.id} className="border-t border-line-soft hover:bg-table-row-hover">
                <td className="py-2.5 pr-3 pl-4">
                  <button type="button" onClick={() => onOpen(o)} className="font-mono text-xs font-semibold text-link hover:underline">
                    {o.code}
                  </button>
                </td>
                <td className="min-w-[240px] px-3 py-2.5">
                  <span className="font-semibold text-ink">{o.account_name}</span>
                  <div className="text-xs text-ink-muted">{o.opportunity_code ? `${o.opportunity_code} · ${o.opportunity_name}` : "No linked opportunity"}</div>
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap">{o.salesperson_name || "—"}</td>
                <td className="px-3 py-2.5">
                  {o.customer_reference ?? <span className="font-semibold text-warning">Waiting for PO</span>}
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap tabular-nums">
                  {o.order_date ? formatDayMonYear(o.order_date) : "—"}
                  {isFutureDate(o.order_date) ? <div className="text-xs font-semibold text-warning">In the future</div> : null}
                </td>
                <td className="px-3 py-2.5 text-right whitespace-nowrap tabular-nums">
                  <span className="font-semibold">{formatMoney(o.order_value, o.currency)}</span>
                  <div className="text-xs text-ink-muted">{o.currency === "USD" ? "USD" : formatMoney(o.order_value_usd)}</div>
                </td>
                <td className={cn("px-3 py-2.5 text-right tabular-nums", v.off ? "font-bold text-attention-fg" : "text-ink-muted")} title={v.title}>
                  {v.label}
                </td>
                <td className="px-3 py-2.5 pr-4">
                  <div className="flex flex-wrap gap-1">
                    <StatusBadge value={o.status} />
                    {o.order_type === "Historical" ? <StatusBadge value="Historical" /> : null}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
        {footer ? <tfoot>{footer}</tfoot> : null}
      </table>
    </div>
  );
}
