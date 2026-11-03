import { useQuery } from "@tanstack/react-query";

import { api } from "./client";

// Audit & History (backend/app/api/v1/endpoints/history.py): one record's change log.

export type HistoryEntry = {
  id: string;
  action: string;
  user_name: string;
  created_at: string;
  changes: Record<string, [unknown, unknown]>;
  details: Record<string, unknown>;
};

/** `admin` = master-data history (Administrators only). */
export function useRecordHistory(entityType: string, entityId: string | null, admin = false) {
  const path = admin ? `/history/admin/${entityType}/${entityId}` : `/history/${entityType}/${entityId}`;
  return useQuery({ queryKey: ["history", entityType, entityId, admin], queryFn: () => api.get<HistoryEntry[]>(path), enabled: !!entityId });
}
