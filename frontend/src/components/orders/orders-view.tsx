"use client";

import * as React from "react";
import { ChevronDown, ChevronUp, Plus } from "lucide-react";

import { EmptyState } from "@/components/forms/empty-state";
import { ExportButton, GRID_EXPORT_BAR_PX, GridExportBar } from "@/components/forms/export-button";
import { FilterToolbar, SearchFilter, SelectFilter } from "@/components/forms/filter-toolbar";
import { GatedButton } from "@/components/forms/gated-button";
import { PaginationBar } from "@/components/forms/pagination-bar";
import { LoadingState, PageShell } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { useFitPageSize } from "@/hooks/use-fit-page-size";
import { useUrlFilter } from "@/hooks/use-url-filter";
import { periodOptions, useConfig } from "@/lib/api/config";
import { fetchAllOrders, useOrder, useOrderSummary, useOrders, type Order, type OrderStatus } from "@/lib/api/orders";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { useCan } from "@/stores/session";
import { OrderFormDrawer } from "./order-form-drawer";
import { ORDER_EXPORT_COLUMNS, OrderTable } from "./order-table";

// /orders (design-ideas/customers/Orders.dc.html, REVIEW items 29-34): a strip of drafts waiting for
// a PO, status tabs, the current orders with Owner and "vs won value" and a totals row, and the
// historical orders in a collapsible section. "Register historical order" is the only manual create path here.

const TABS: { value: "" | OrderStatus; label: string; key: "all" | OrderStatus }[] = [
  { value: "", label: "All current", key: "all" },
  { value: "Draft", label: "Draft", key: "Draft" },
  { value: "Open", label: "Open", key: "Open" },
  { value: "Completed", label: "Completed", key: "Completed" },
  { value: "Cancelled", label: "Cancelled", key: "Cancelled" },
];

export function OrdersView() {
  const PAGE = useFitPageSize(56, { extra: GRID_EXPORT_BAR_PX });
  const HISTORY_PAGE = PAGE;
  const cfg = useConfig().data;
  const { filter, setFilter, patch } = useUrlFilter();
  const status = (TABS.find((t) => t.value === filter.status)?.value ?? "") as "" | OrderStatus;
  const shared = { search: filter.search ?? "", period: filter.period ?? "" };

  // Paging belongs to one filter + tab: changing either starts again at page one.
  const pageKey = JSON.stringify([shared, status]);
  const [paging, setPaging] = React.useState({ key: pageKey, skip: 0 });
  const skip = paging.key === pageKey ? paging.skip : 0;

  const [selected, setSelected] = React.useState<Order | null>(null);
  const [registering, setRegistering] = React.useState(false);
  const [showHistory, setShowHistory] = React.useState(false);
  const [historySkip, setHistorySkip] = React.useState(0);
  // Notification links (?open=<id>) open that order once.
  const linked = useOrder(filter.open && !selected ? filter.open : null);
  const [dismissed, setDismissed] = React.useState(false);
  const current = selected ?? (!dismissed ? linked.data ?? null : null);

  const summary = useOrderSummary({ ...shared, status });
  const list = useOrders({ ...shared, status, order_type: "Current" }, skip, PAGE);
  const drafts = useOrders({ status: "Draft", order_type: "Current" }, 0, 6, { enabled: !!summary.data?.drafts_count });
  const history = useOrders({ ...shared, order_type: "Historical" }, historySkip, HISTORY_PAGE, { enabled: showHistory });
  const s = summary.data;

  const canRegister = useCan("order.view_all");
  const waitingDrafts = [...(drafts.data?.items ?? [])].sort((a, b) => (b.days_waiting ?? -1) - (a.days_waiting ?? -1));
  const filtered = !!(shared.search || shared.period);

  return (
    <PageShell
      crumbs={[{ label: "Customers" }, { label: "Customer Orders" }]}
      title="Customer orders"
      subtitle="A draft order is created when an opportunity is won. Confirming it with the customer's PO counts it in customer value."
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <ExportButton
            size="lg"
            title="Customer orders"
            columns={ORDER_EXPORT_COLUMNS}
            rows={() => fetchAllOrders({ ...shared, status, order_type: "Current" })}
            disabled={!list.data?.total}
          />
          <GatedButton
            size="lg"
            reason={canRegister ? null : "Only an order maintainer can register historical orders"}
            onClick={() => setRegistering(true)}
          >
            <Plus className="size-4" /> Register historical order
          </GatedButton>
        </div>
      }
    >
      {s && s.drafts_count > 0 ? (
        <section aria-label="Drafts waiting for a PO" className="mb-4 flex flex-col gap-2.5 rounded-xl border border-warning-border bg-warning-wash px-4 py-3.5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-md font-bold text-attention-fg">
              {s.drafts_count} won {s.drafts_count === 1 ? "deal is" : "deals are"} waiting for a customer PO
            </h2>
            <span className="text-sm text-attention-fg tabular-nums">{formatMoney(s.drafts_total_usd)} not yet counted in customer value</span>
          </div>
          <div className="grid gap-2.5 [grid-template-columns:repeat(auto-fit,minmax(240px,1fr))]">
            {waitingDrafts.map((o) => (
              <button
                key={o.id}
                type="button"
                onClick={() => setSelected(o)}
                className="flex flex-col gap-1 rounded-lg border border-warning-border bg-surface px-3.5 py-3 text-left hover:border-warning-strong"
              >
                <span className="flex justify-between gap-2">
                  <b className="min-w-0 truncate">{o.account_name}</b>
                  <span className="font-bold tabular-nums">{formatMoney(o.order_value_usd)}</span>
                </span>
                <span className="truncate text-xs text-ink-muted">{o.opportunity_name || o.code}</span>
                <span className="mt-0.5 flex justify-between gap-2 text-xs">
                  <span className={cn("font-semibold", (o.days_waiting ?? 0) > 30 ? "text-danger" : "text-attention-fg")}>
                    {o.days_waiting == null ? "Won date not shown" : `Waiting ${o.days_waiting} ${o.days_waiting === 1 ? "day" : "days"} since won`}
                  </span>
                  <span className="font-bold text-brand">Confirm PO ›</span>
                </span>
              </button>
            ))}
          </div>
          {s.drafts_count > waitingDrafts.length ? (
            <button type="button" className="self-start text-xs font-semibold text-link hover:underline" onClick={() => patch({ status: "Draft" })}>
              Show all {s.drafts_count} drafts
            </button>
          ) : null}
        </section>
      ) : null}

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="Order status" className="flex flex-wrap gap-1.5">
          {TABS.map((t) => {
            const on = status === t.value;
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => patch({ status: t.value })}
                className={cn(
                  "inline-flex h-10 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold",
                  on ? "border-brand bg-brand text-white" : "border-line bg-surface text-ink-body hover:border-brand-border"
                )}
              >
                {t.label} <span className="tabular-nums opacity-75">{s ? s.counts[t.key] : "…"}</span>
              </button>
            );
          })}
        </div>
      </div>
      <FilterToolbar active={filtered} onReset={() => setFilter(status ? { status } : {})}>
        <SearchFilter aria-label="Search" placeholder="Order, PO or account" value={filter.search ?? ""} onChange={(e) => patch({ search: e.target.value })} />
        <SelectFilter width="xl" aria-label="Order date" value={filter.period ?? ""} onChange={(e) => patch({ period: e.target.value })}>
          {periodOptions(cfg).map((o) => (
            <option key={o.value} value={o.value}>{o.value ? `Ordered: ${o.label.trim()}` : "Order date [All]"}</option>
          ))}
        </SelectFilter>
      </FilterToolbar>

      {list.isLoading ? (
        <LoadingState />
      ) : list.isError ? (
        <QueryErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data?.items.length ? (
        <EmptyState>{filtered || status ? "No orders match these filters." : "No customer orders yet. Draft orders arrive when an opportunity is Closed Won."}</EmptyState>
      ) : (
        <section aria-label="Orders" className="overflow-hidden rounded-card border border-glass-line bg-glass-card shadow-card backdrop-blur-[var(--blur-card)]">
          <GridExportBar
            title="Customer orders"
            columns={ORDER_EXPORT_COLUMNS}
            rows={() => fetchAllOrders({ ...shared, status, order_type: "Current" })}
          />
          <OrderTable
            items={list.data.items}
            onOpen={setSelected}
            footer={
              <tr className="border-t-2 border-line bg-surface-subtle">
                <td colSpan={5} className="py-2.5 pr-3 pl-4 font-semibold tabular-nums">
                  {s ? s.count : list.data.total} {(s ? s.count : list.data.total) === 1 ? "order" : "orders"}
                  {!status ? <span className="ml-1 font-normal text-ink-muted">(cancelled not counted)</span> : null}
                </td>
                <td className="px-3 py-2.5 text-right font-bold tabular-nums" title="Total in USD">{s ? formatMoney(s.total_usd) : "…"}</td>
                <td colSpan={2} />
              </tr>
            }
          />
          <div className="border-t border-line-soft px-4 py-1">
            <PaginationBar skip={skip} limit={PAGE} total={list.data.total} onPageChange={(next) => setPaging({ key: pageKey, skip: next })} />
          </div>
        </section>
      )}

      <section aria-label="Historical orders" className="mt-4 rounded-card border border-glass-line bg-glass-card shadow-card backdrop-blur-[var(--blur-card)]">
        <button
          type="button"
          aria-expanded={showHistory}
          onClick={() => setShowHistory((o) => !o)}
          className="flex w-full items-center justify-between gap-3 px-4.5 py-3.5 text-left"
        >
          <span>
            <b>Historical orders</b>{" "}
            <span className="text-ink-muted">
              · {s ? `${s.historical_count} ${s.historical_count === 1 ? "order" : "orders"} from before CRMpulse · ${formatMoney(s.historical_total_usd)}` : "…"}
            </span>
          </span>
          {showHistory ? <ChevronUp className="size-4 text-ink-muted" aria-hidden /> : <ChevronDown className="size-4 text-ink-muted" aria-hidden />}
        </button>
        {showHistory ? (
          history.isLoading ? (
            <LoadingState />
          ) : history.isError ? (
            <div className="px-4 pb-4"><QueryErrorState error={history.error} onRetry={() => history.refetch()} /></div>
          ) : !history.data?.items.length ? (
            <div className="px-4 pb-4"><EmptyState>No historical orders.</EmptyState></div>
          ) : (
            <div className="border-t border-line-soft">
              <div className="flex justify-end px-4 py-2">
                <ExportButton
                  size="sm"
                  title="Historical orders"
                  columns={ORDER_EXPORT_COLUMNS}
                  rows={() => fetchAllOrders({ ...shared, order_type: "Historical" })}
                />
              </div>
              <OrderTable items={history.data.items} onOpen={setSelected} />
              <div className="border-t border-line-soft px-4 py-1">
                <PaginationBar skip={historySkip} limit={HISTORY_PAGE} total={history.data.total} onPageChange={setHistorySkip} />
              </div>
            </div>
          )
        ) : null}
      </section>

      <OrderFormDrawer
        open={registering || !!current}
        order={registering ? null : current}
        preset={registering ? { order_type: "Historical" } : undefined}
        onClose={() => { setRegistering(false); setSelected(null); setDismissed(true); }}
      />
    </PageShell>
  );
}
