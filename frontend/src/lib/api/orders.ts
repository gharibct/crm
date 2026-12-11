import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { toQuery, type UrlFilter } from "@/hooks/use-url-filter";
import { api, type Page } from "./client";
import { fetchAll } from "./paging";

// Mirrors backend/app/schemas/order.py (Basic Customer Order Register).

export type OrderStatus = "Draft" | "Open" | "Completed" | "Cancelled";
export const ORDER_STATUSES: OrderStatus[] = ["Draft", "Open", "Completed", "Cancelled"];
export type OrderType = "Current" | "Historical";

export type Order = {
  id: string;
  code: string;
  account_id: string;
  account_name: string;
  opportunity_id: string | null;
  opportunity_code: string;
  opportunity_name: string;
  customer_reference: string | null;
  order_date: string | null;
  order_value: number;
  currency: string;
  exchange_rate: number;
  order_value_usd: number;
  status: OrderStatus;
  order_type: OrderType;
  expected_completion_date: string | null;
  actual_completion_date: string | null;
  salesperson_id: string | null;
  salesperson_name: string;
  cancellation_reason: string | null;
  /** Why the opportunity's orders don't add up to its won value (required to confirm then). */
  variance_reason: string | null;
  remarks: string | null;
  /** Current orders of a won opportunity: its won value, in the opportunity's currency. */
  won_value: number | null;
  won_currency: string;
  won_rate: number | null;
  /** Draft current orders: days since the opportunity was won. */
  days_waiting: number | null;
  can_edit: boolean;
  created_at: string;
};

export type OrderPayload = {
  order_type?: OrderType;
  opportunity_id?: string | null;
  account_id?: string | null;
  customer_reference?: string | null;
  order_date?: string | null;
  order_value?: number;
  currency?: string | null;
  expected_completion_date?: string | null;
  salesperson_id?: string | null;
  remarks?: string | null;
  variance_reason?: string | null;
  status?: OrderStatus;
};

/** Why a PO value differs from the won value (OrderConfirm design). "Other" asks for free text; the stored
 *  `variance_reason` is the chosen label, or the typed text for Other. */
export const VARIANCE_REASONS = [
  "Discount agreed at PO",
  "Scope changed",
  "Tax or currency difference",
  "Phased order (more POs to follow)",
] as const;

/** Register header figures (USD), server-side over everything the caller may see. */
export type OrderSummary = {
  counts: Record<"all" | OrderStatus, number>;
  count: number;
  total_usd: number;
  historical_count: number;
  historical_total_usd: number;
  drafts_count: number;
  drafts_total_usd: number;
};

const KEY = ["orders"] as const;

export function useOrderSummary(f: UrlFilter) {
  const p = toQuery(f);
  return useQuery({
    queryKey: [...KEY, "summary", p.toString()],
    queryFn: () => api.get<OrderSummary>(`/orders/summary?${p.toString()}`),
    placeholderData: keepPreviousData,
  });
}

export function useOrders(f: UrlFilter, skip: number, limit: number, { enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    enabled,
    queryKey: [...KEY, "list", toQuery(f).toString(), skip, limit],
    queryFn: () => {
      const p = toQuery(f);
      p.set("skip", String(skip));
      p.set("limit", String(limit));
      return api.get<Page<Order>>(`/orders?${p.toString()}`);
    },
    placeholderData: keepPreviousData,
  });
}

export function useOrder(id: string | null) {
  return useQuery({ queryKey: [...KEY, "one", id], queryFn: () => api.get<Order>(`/orders/${id}`), enabled: !!id });
}

function useInvalidating<V, R>(fn: (v: V) => Promise<R>) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => queryClient.invalidateQueries() });
}

export const useCreateOrder = () => useInvalidating((p: OrderPayload) => api.post<Order>("/orders", p));
export const useUpdateOrder = () =>
  useInvalidating(({ id, ...p }: { id: string } & OrderPayload) => api.patch<Order>(`/orders/${id}`, p));
export const useOrderStatus = () =>
  useInvalidating(({ id, ...p }: { id: string; status: OrderStatus; cancellation_reason?: string | null; completion_date?: string | null; variance_reason?: string | null }) =>
    api.post<Order>(`/orders/${id}/status`, p)
  );

export const fetchAllOrders = (f: UrlFilter) => fetchAll<Order>("/orders", toQuery(f));
