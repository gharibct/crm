import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "./client";
import type { AssistantStatus } from "./assistant";

// Claude connector (docs/MCP_SERVER.md; backend schemas/mcp.py): the consent page, the user's own connections and the
// Administration card. The connector itself is used by Claude, never by this app.

export type Consent = {
  client_name: string | null;
  redirect_host: string;
  local: boolean;
  user_name: string;
  environment_label: string;
  blocked_code: "MCP_OFF" | "MCP_NO_PERMISSION" | null;
  blocked_message: string | null;
};

export type McpGrant = { id: string; client_name: string; connected_at: string; last_used_at: string | null };

export type McpAdmin = {
  server_enabled: boolean;
  connector_url: string;
  environment_label: string;
  mcp_enabled: boolean;
  active_connections: number;
};

/** Tool names in the question log (channel "mcp"). */
export const MCP_TOOL_LABELS: Record<string, string> = {
  sales_performance: "Sales performance",
  pipeline_summary: "Pipeline summary",
  target_achievement: "Target vs achievement",
  lead_summary: "Lead summary",
  account_snapshot: "Account snapshot",
  my_summary: "My summary",
  get_reference_data: "Reference data",
  search_accounts: "Search accounts",
  list_opportunities: "List opportunities",
  get_opportunity: "Opportunity details",
  list_leads: "List leads",
  get_account: "Account details",
  list_activities: "List activities",
};

const KEY = ["mcp"] as const;

/** Whether this server offers the connector. The assistant's own status call, but asked also when the assistant UI is
 *  switched off: the two are independent. */
export function useMcpAvailable(): boolean {
  const { data } = useQuery({
    queryKey: ["assistant", "status"],
    queryFn: () => api.get<AssistantStatus>("/assistant/status"),
    staleTime: 60_000,
  });
  return data?.mcp_available ?? false;
}

export function useConsentRequest(req: string) {
  return useQuery({
    queryKey: [...KEY, "consent", req],
    queryFn: () => api.get<Consent>(`/oauth/consent?${new URLSearchParams({ req })}`),
    enabled: !!req,
    retry: false,
  });
}

export function useConsent() {
  return useMutation({
    mutationFn: (body: { req: string; approve: boolean }) => api.post<{ redirect: string }>("/oauth/consent", body),
  });
}

export function useMcpGrants() {
  return useQuery({ queryKey: [...KEY, "grants"], queryFn: () => api.get<McpGrant[]>("/mcp/grants") });
}

export function useRevokeGrant() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete<void>(`/mcp/grants/${id}`),
    onSettled: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}

export function useMcpAdmin() {
  return useQuery({ queryKey: [...KEY, "admin"], queryFn: () => api.get<McpAdmin>("/mcp/admin") });
}

export function useUpdateMcpAdmin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (mcp_enabled: boolean) => api.put<McpAdmin>("/mcp/admin", { mcp_enabled }),
    onSuccess: (data) => {
      qc.setQueryData([...KEY, "admin"], data);
      qc.invalidateQueries({ queryKey: ["assistant", "status"] });
    },
  });
}

export function useRevokeAllGrants() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<{ revoked: number }>("/mcp/admin/revoke-all"),
    onSettled: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}
