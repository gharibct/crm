"use client";

import * as React from "react";

import { OrderFormDrawer } from "@/components/orders/order-form-drawer";
import { Button } from "@/components/ui/button";
import type { HomeSummary } from "@/lib/api/home";
import { useOrder } from "@/lib/api/orders";
import { formatMoney } from "@/lib/money";
import { HomeCard, RecordLink, Row, plural } from "./home-parts";

/** Opens the existing order drawer on one Draft order; confirming only changes the order (Draft to Open). */
function OrderConfirm({ id, onClose }: { id: string; onClose: () => void }) {
  const order = useOrder(id).data;
  return order ? <OrderFormDrawer open order={order} onClose={onClose} /> : null;
}

/** Salesperson: their won deals whose order still waits for the PO. */
export function OrdersSection({ data }: { data: HomeSummary }) {
  const [confirm, setConfirm] = React.useState<string | null>(null);
  const orders = data.waiting.draft_orders;
  const count = orders?.count ?? 0;
  return (
    <>
      <HomeCard
        title="Orders awaiting confirmation"
        subtitle={count ? `${plural(count, "won deal")} without a PO` : "Won deals without a PO"}
        empty="None of your won deals is waiting for a PO."
        isEmpty={!orders?.rows.length}
        note={
          count
            ? `Confirming a PO only updates the order: its value then counts in customer value (${formatMoney(orders!.total_value)} waiting). The won opportunity and your forecast do not change.`
            : undefined
        }
      >
        {orders?.rows.map((o) => (
          <Row
            key={o.id}
            main={o.opportunity_id ? <RecordLink href={`/opportunities/${o.opportunity_id}`}>{o.opportunity_name || o.code}</RecordLink> : o.code}
            caption={`Draft order ${o.code} · won ${plural(o.days_waiting, "day")} ago`}
            aside={
              <>
                <span className="text-sm font-semibold text-ink tabular-nums">{formatMoney(o.value)}</span>
                <Button variant="outline" onClick={() => setConfirm(o.id)}>
                  Confirm PO
                </Button>
              </>
            }
          />
        ))}
      </HomeCard>
      {confirm ? <OrderConfirm id={confirm} onClose={() => setConfirm(null)} /> : null}
    </>
  );
}
