"use client";

import * as React from "react";
import Link from "next/link";

import { OrderFormDrawer } from "@/components/orders/order-form-drawer";
import { GatedButton } from "@/components/forms/gated-button";
import { HeaderKpi } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import type { HomeSummary } from "@/lib/api/home";
import { useOrder } from "@/lib/api/orders";
import { formatMoney } from "@/lib/money";
import { HomeCard, Nb, Pill, RecordLink, Row, plural } from "./home-parts";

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

/** Sales Manager: accounts their team sent for approval, oldest first. Approve / Send back happen on the account
 *  page's action bar, with the details in view. */
export function ApprovalsSection({ data }: { data: HomeSummary }) {
  const { fresh_accounts: fresh, can_approve } = data.waiting;
  return (
    <HomeCard
      title="Waiting on you"
      subtitle={`${plural(fresh?.count ?? 0, "account")} to approve`}
      empty="No account is waiting for your approval."
      isEmpty={!fresh?.rows.length}
      note="Nothing can be logged or sold on an account until it is approved."
    >
      {fresh?.rows.map((a) => (
        <Row
          key={a.id}
          main={<RecordLink href={`/accounts/${a.id}`}>{a.name}</RecordLink>}
          caption={
            <>
              Created by <Nb>{a.created_by_name}</Nb> · {a.days_waiting ? `waiting ${plural(a.days_waiting, "day")}` : "today"}
            </>
          }
          aside={
            <>
              <Pill tone="warning">Pending</Pill>
              {can_approve ? (
                <Button asChild variant="outline">
                  <Link href={`/accounts/${a.id}`}>Review</Link>
                </Button>
              ) : (
                <GatedButton variant="outline" reason="Only an account approver approves accounts">
                  Review
                </GatedButton>
              )}
            </>
          }
        />
      ))}
    </HomeCard>
  );
}

/** Sales Head: "Waiting on you" as the page-header KPIs (as on Pipeline & Forecast); each opens its filtered list. */
export function WaitingKpis({ data }: { data: HomeSummary }) {
  const { draft_orders: orders, fresh_accounts: fresh } = data.waiting;
  return (
    <>
      <Link href="/accounts?account_status=Pending%20Approval" className="min-w-[150px] rounded-tile hover:bg-brand-wash">
        <HeaderKpi
          label="Accounts to approve"
          value={fresh?.count ?? 0}
          sub={fresh?.count ? `Oldest ${plural(fresh.oldest_days, "day")}` : "Nothing waiting"}
        />
      </Link>
      <Link href="/orders?status=Draft" className="min-w-[150px] rounded-tile hover:bg-brand-wash">
        <HeaderKpi
          label="Won deals without a PO"
          value={orders?.count ?? 0}
          badge={orders?.count ? formatMoney(orders.total_value) : undefined}
          sub={orders?.count ? `Oldest ${plural(orders.oldest_days, "day")}` : "Nothing waiting"}
        />
      </Link>
    </>
  );
}
