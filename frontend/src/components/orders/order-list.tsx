"use client";

import * as React from "react";
import { Plus } from "lucide-react";

import { EmptyState } from "@/components/forms/empty-state";
import { PaginationBar } from "@/components/forms/pagination-bar";
import { StatusBadge } from "@/components/forms/status-badge";
import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import type { UrlFilter } from "@/hooks/use-url-filter";
import { useOrder, useOrders, type Order } from "@/lib/api/orders";
import { formatDayMonYear } from "@/lib/format-date";
import { formatMoney } from "@/lib/money";
import { OrderFormDrawer, type OrderPreset } from "./order-form-drawer";

const PAGE = 25;

export function OrderList({ filter, preset, canCreate = true, openId }: { filter: UrlFilter; preset?: OrderPreset; canCreate?: boolean; openId?: string }) {
  const [skip, setSkip] = React.useState(0);
  const list = useOrders(filter, skip, PAGE);
  const [selected, setSelected] = React.useState<Order | null>(null);
  const [creating, setCreating] = React.useState(false);
  const linked = useOrder(openId && !selected ? openId : null);
  const [dismissed, setDismissed] = React.useState(false);
  const current = selected ?? (!dismissed ? linked.data ?? null : null);

  return (
    <div>
      {canCreate ? (
        <div className="mb-3 flex justify-end">
          <Button size="sm" onClick={() => setCreating(true)}>
            <Plus className="size-3.5" /> Register order
          </Button>
        </div>
      ) : null}
      {list.isLoading ? (
        <LoadingState />
      ) : list.isError ? (
        <QueryErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data?.items.length ? (
        <EmptyState>No customer orders.</EmptyState>
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border border-table-border bg-white">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-table-head-border bg-table-head-bg text-left text-xs font-bold tracking-wide text-table-head-fg uppercase">
                  <th className="px-3 py-3">Order</th>
                  <th className="px-3 py-3">Account / Opportunity</th>
                  <th className="px-3 py-3">PO / Contract</th>
                  <th className="px-3 py-3">Order date</th>
                  <th className="px-3 py-3 text-right">Order value</th>
                  <th className="px-3 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-table-divider">
                {list.data.items.map((o) => (
                  <tr key={o.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setSelected(o)}>
                    <td className="px-3 py-2.5 font-mono text-xs">{o.code}</td>
                    <td className="px-3 py-2.5">
                      {o.account_name}
                      <div className="text-xs text-slate-500">{o.initiative_code ? `${o.initiative_code} · ${o.initiative_name}` : "No linked opportunity"}</div>
                    </td>
                    <td className="px-3 py-2.5">{o.customer_reference ?? "—"}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap">{o.order_date ? formatDayMonYear(o.order_date) : "—"}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {formatMoney(o.order_value, o.currency)}
                      {o.currency !== "USD" ? <div className="text-xs text-slate-500">{formatMoney(o.order_value_usd)}</div> : null}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap gap-1">
                        <StatusBadge value={o.status} />
                        {o.order_type === "Historical" ? <StatusBadge value="Historical" /> : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <PaginationBar skip={skip} limit={PAGE} total={list.data.total} onPageChange={setSkip} />
        </>
      )}
      <OrderFormDrawer
        open={creating || !!current}
        order={creating ? null : current}
        preset={creating ? preset : undefined}
        onClose={() => { setCreating(false); setSelected(null); setDismissed(true); }}
      />
    </div>
  );
}
