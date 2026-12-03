"use client";

import { Sheet, SheetContent } from "@/components/ui/sheet";
import type { Order, OrderType } from "@/lib/api/orders";
import { OrderDetailForm } from "./order-detail-form";
import { OrderRegisterForm } from "./order-register-form";

/** `order_type` fixes the type of a new order: the register's header button opens it as "Historical". */
export type OrderPreset = { opportunity_id?: string; opportunity_label?: string; account_id?: string; account_name?: string; order_type?: OrderType };

// An existing order opens the confirm / edit drawer (OrderConfirm design); no order opens the
// registration form.
export function OrderFormDrawer({ open, order, preset, onClose }: { open: boolean; order: Order | null; preset?: OrderPreset; onClose: () => void }) {
  return (
    <Sheet open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetContent className="lg:w-[44%]">
        {open ? order ? <OrderDetailForm key={order.id} order={order} onClose={onClose} /> : <OrderRegisterForm preset={preset} onClose={onClose} /> : null}
      </SheetContent>
    </Sheet>
  );
}
