import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "./client";

// Ownership history and Bulk Ownership Transfer (backend/app/api/v1/endpoints/ownership.py). Edit screens and the
// bulk screen share one transfer on the server, so both leave the same history.

export type OwnedEntity = "account" | "lead" | "opportunity";

export const OWNED_ENTITY_LABELS: Record<OwnedEntity, { one: string; many: string }> = {
  account: { one: "Account", many: "Accounts" },
  lead: { one: "Lead", many: "Leads" },
  opportunity: { one: "Opportunity", many: "Opportunities" },
};

/** From from_date to to_date (null = today), owner_name owned the record. */
export type OwnershipPeriod = {
  owner_id: string;
  owner_name: string;
  from_date: string;
  to_date: string | null;
  reason: string | null;
  changed_by_name: string;
  recorded_at: string | null;
};

export function useOwnershipHistory(entityType: OwnedEntity, entityId: string | null) {
  return useQuery({
    queryKey: ["ownership", "history", entityType, entityId],
    queryFn: () => api.get<OwnershipPeriod[]>(`/ownership/history/${entityType}/${entityId}`),
    enabled: !!entityId,
  });
}

export type TransferCandidate = {
  entity_type: OwnedEntity;
  id: string;
  code: string;
  name: string;
  account_name: string;
  status: string;
  value: number | null;
  currency: string | null;
  expected_close_date: string | null;
  /** Why the caller can't transfer it (same rules as its edit screen); null = transferable. */
  blocked_code: string | null;
  blocked_reason: string | null;
  /** The earliest effective date: when the current owner took over. */
  owner_since: string;
};

export type TransferCandidates = {
  from_user_id: string;
  from_user_name: string;
  from_user_active: boolean;
  accounts: TransferCandidate[];
  leads: TransferCandidate[];
  opportunities: TransferCandidate[];
  closed_leads: number;
  closed_opportunities: number;
};

export function useTransferCandidates(fromUserId: string | null) {
  return useQuery({
    queryKey: ["ownership", "candidates", fromUserId],
    queryFn: () => api.get<TransferCandidates>(`/ownership/transfer/candidates?from_user_id=${fromUserId}`),
    enabled: !!fromUserId,
  });
}

export type BulkTransferPayload = {
  from_user_id: string;
  effective_date: string | null;
  reason: string;
  items: { entity_type: OwnedEntity; id: string; to_user_id: string }[];
};

export type BulkTransferResult = { batch: string; accounts: number; leads: number; opportunities: number };

/** One failed record of a refused batch (422 TRANSFER_BLOCKED: nothing was saved). */
export type TransferError = { entity_type: OwnedEntity; id: string; code: string; name: string; message: string };

export function useBulkTransfer() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: BulkTransferPayload) => api.post<BulkTransferResult>("/ownership/transfer", body),
    // Owners change across accounts, leads, opportunities, dashboards and notifications.
    onSuccess: () => queryClient.invalidateQueries(),
  });
}
