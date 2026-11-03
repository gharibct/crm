"use client";

import { FilterToolbar, SearchFilter, SelectFilter } from "@/components/forms/filter-toolbar";
import { PageShell } from "@/components/shared/page-shell";
import { useUrlFilter } from "@/hooks/use-url-filter";
import { periodOptions, useConfig } from "@/lib/api/config";
import { ORDER_STATUSES } from "@/lib/api/orders";
import { OrderList } from "./order-list";

export function OrdersView() {
  const cfg = useConfig().data;
  const { filter, setFilter, patch } = useUrlFilter();
  return (
    <PageShell
      crumbs={[{ label: "Customers" }, { label: "Customer Orders" }]}
      title="Customer Order Register"
      subtitle="Draft orders arrive automatically on Closed Won; confirm them with the customer PO. Confirmed orders drive Customer Value."
    >
      <FilterToolbar active={["search", "status", "order_type", "period"].some((k) => !!filter[k])} onReset={() => setFilter({})}>
        <SearchFilter aria-label="Search" placeholder="Order number, PO reference or account…" value={filter.search ?? ""} onChange={(e) => patch({ search: e.target.value })} />
        <SelectFilter aria-label="Status" value={filter.status ?? ""} onChange={(e) => patch({ status: e.target.value })}>
          <option value="">Status [All]</option>
          {ORDER_STATUSES.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </SelectFilter>
        <SelectFilter aria-label="Type" value={filter.order_type ?? ""} onChange={(e) => patch({ order_type: e.target.value })}>
          <option value="">Order type [All]</option>
          <option value="Current">Current</option>
          <option value="Historical">Historical</option>
        </SelectFilter>
        <SelectFilter width="xl" aria-label="Order date" value={filter.period ?? ""} onChange={(e) => patch({ period: e.target.value })}>
          {periodOptions(cfg).map((o) => (
            <option key={o.value} value={o.value}>{o.value ? `Ordered: ${o.label.trim()}` : "Order date [All]"}</option>
          ))}
        </SelectFilter>
      </FilterToolbar>
      <OrderList filter={filter} openId={filter.open} />
    </PageShell>
  );
}
