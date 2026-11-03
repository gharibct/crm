import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { toQuery, type UrlFilter } from "@/hooks/use-url-filter";
import { api, type Page } from "./client";

// Mirrors backend/app/schemas/order.py (Basic Customer Order Register).

export type OrderStatus = "Draft" | "Open" | "Completed" | "Cancelled";
export const ORDER_STATUSES: OrderStatus[] = ["Draft", "Open", "Completed", "Cancelled"];
export type OrderType = "Current" | "Historical";

export type Order = {
  id: string;
  code: string;
  account_id: string;
  account_name: string;
  initiative_id: string | null;
  initiative_code: string;
  initiative_name: string;
  customer_reference: string | null;
  order_date: string | null;
  order_value: number;
  currency: string;
  order_value_usd: number;
  status: OrderStatus;
  order_type: OrderType;
  expected_completion_date: string | null;
  actual_completion_date: string | null;
  salesperson_id: string | null;
  salesperson_name: string;
  cancellation_reason: string | null;
  remarks: string | null;
  can_edit: boolean;
  created_at: string;
};

export type OrderPayload = {
  order_type?: OrderType;
  initiative_id?: string | null;
  account_id?: string | null;
  customer_reference?: string | null;
  order_date?: string | null;
  order_value?: number;
  currency?: string | null;
  expected_completion_date?: string | null;
  salesperson_id?: string | null;
  remarks?: string | null;
  status?: OrderStatus;
};

const KEY = ["orders"] as const;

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
  useInvalidating(({ id, ...p }: { id: string; status: OrderStatus; cancellation_reason?: string | null; completion_date?: string | null }) =>
    api.post<Order>(`/orders/${id}/status`, p)
  );
