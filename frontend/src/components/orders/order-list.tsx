"use client";

import * as React from "react";
import { Plus } from "lucide-react";

import { EmptyState } from "@/components/forms/empty-state";
import { ExportButton } from "@/components/forms/export-button";
import { PaginationBar } from "@/components/forms/pagination-bar";
import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import type { UrlFilter } from "@/hooks/use-url-filter";
import { useFitPageSize } from "@/hooks/use-fit-page-size";
import { fetchAllOrders, useOrders, type Order } from "@/lib/api/orders";
import { OrderFormDrawer, type OrderPreset } from "./order-form-drawer";
import { ORDER_EXPORT_COLUMNS, OrderTable } from "./order-table";

/** The orders of one account (account page, Orders tab). The full register is /orders. */
export function OrderList({ filter, preset, canCreate = true }: { filter: UrlFilter; preset?: OrderPreset; canCreate?: boolean }) {
  const [skip, setSkip] = React.useState(0);
  const PAGE = useFitPageSize(56);
  const list = useOrders(filter, skip, PAGE);
  const [selected, setSelected] = React.useState<Order | null>(null);
  const [creating, setCreating] = React.useState(false);

  return (
    <div>
      <div className="mb-3 flex justify-end gap-2">
        <ExportButton size="sm" title="Account orders" columns={ORDER_EXPORT_COLUMNS} rows={() => fetchAllOrders(filter)} disabled={!list.data?.total} />
        {canCreate ? (
          <Button size="sm" onClick={() => setCreating(true)}>
            <Plus className="size-3.5" /> Register order
          </Button>
        ) : null}
      </div>
      {list.isLoading ? (
        <LoadingState />
      ) : list.isError ? (
        <QueryErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data?.items.length ? (
        <EmptyState>No customer orders.</EmptyState>
      ) : (
        <>
          <section className="overflow-hidden rounded-card border border-glass-line bg-glass-card shadow-card backdrop-blur-[var(--blur-card)]">
            <OrderTable items={list.data.items} onOpen={setSelected} />
          </section>
          <PaginationBar skip={skip} limit={PAGE} total={list.data.total} onPageChange={setSkip} />
        </>
      )}
      <OrderFormDrawer
        open={creating || !!selected}
        order={creating ? null : selected}
        preset={creating ? preset : undefined}
        onClose={() => { setCreating(false); setSelected(null); }}
      />
    </div>
  );
}
