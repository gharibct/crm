import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { ASSISTANT_UI_ENABLED } from "@/lib/app-config";
import type { Capture } from "./agents";
import { api, type Page } from "./client";

// Ask CRMpulse (docs/AI_ASSISTANT.md; backend schemas/assistant.py). The model only routes a question to one of the
// question types; every figure comes from the same services the screens use, already limited to the caller's scope.

export type AssistantStatusCode = "answered" | "clarify" | "unsupported" | "no_access" | "no_data" | "failed" | "capture";
export type QuestionType =
  | "sales_performance"
  | "pipeline"
  | "target_achievement"
  | "lead_summary"
  | "account_snapshot"
  | "my_summary"
  | "unsupported";

export const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  sales_performance: "Sales performance",
  pipeline: "Pipeline",
  target_achievement: "Target vs achievement",
  lead_summary: "Lead summary",
  account_snapshot: "Account snapshot",
  my_summary: "My summary",
  unsupported: "Not supported",
};

/** What an AI agent run was for (channel "agent", backend enums.AgentCall). */
export const AGENT_CALL_LABELS: Record<string, string> = {
  intake: "Question or record?",
  capture: "Capture",
  review: "Deal review",
  commentary: "Weekly commentary",
};

export const STATUS_LABELS: Record<AssistantStatusCode, string> = {
  answered: "Answered",
  clarify: "Asked back",
  unsupported: "Not supported",
  no_access: "No access",
  no_data: "No data",
  failed: "Failed",
  capture: "Draft",
};

export type AnswerFilter = { key: string; label: string; value: string };
export type TileFormat = "money" | "count" | "percent" | "days" | "text";
export type AnswerTile = {
  key: string;
  label: string;
  value: number | string | null;
  format: TileFormat;
  sub: string | null;
  tone: "pos" | "neg" | "neutral";
};
export type ChartSeries = { key: string; label: string; token: string };
export type ChartPoint = { label: string; values: Record<string, number | null>; href: string | null };
export type ChartKind = "bar" | "column" | "stacked_bar" | "stacked_column" | "donut";
export type ChartUnit = "money" | "count" | "percent";
export type AnswerChart = {
  id: string;
  title: string;
  kind: ChartKind;
  unit: ChartUnit;
  series: ChartSeries[];
  points: ChartPoint[];
  marker_key: string | null;
};
export type ColumnFormat = "money" | "count" | "percent" | "date" | "text";
export type AnswerColumn = { key: string; label: string; format: ColumnFormat };
export type AnswerTable = {
  title: string;
  columns: AnswerColumn[];
  rows: Record<string, unknown>[];
  total_rows: number;
  row_href_key: string | null;
};
export type AnswerLink = { label: string; href: string };
export type ClarifyOption = { id: string; label: string; sub: string | null };
export type Clarify = { param: string; prompt: string; options: ClarifyOption[] };
export type Route = { type: QuestionType; params: Record<string, unknown> };

export type AssistantAnswer = {
  query_id: string;
  status: AssistantStatusCode;
  question: string | null;
  question_type: QuestionType | null;
  title: string | null;
  summary: string | null;
  filters: AnswerFilter[];
  tiles: AnswerTile[];
  charts: AnswerChart[];
  table: AnswerTable | null;
  link: AnswerLink | null;
  clarify: Clarify | null;
  route: Route | null;
  message: string | null;
  examples: string[];
  /** Status "capture": not a question, it became a draft (docs/AI_AGENTS.md). */
  capture: Capture | null;
  reporting_currency: string;
  generated_at: string;
};

export type AssistantStatus = {
  available: boolean;
  enabled: boolean;
  healthy: boolean;
  can_ask: boolean;
  reason: "not_configured" | "off" | "no_permission" | "unhealthy" | null;
  examples: string[];
  max_question_chars: number;
  /** The box also takes text to record (the capture agent), which may be longer than a question. */
  can_capture: boolean;
  /** The weekly review is on and this user's role has it. */
  can_review: boolean;
  max_capture_chars: number;
  /** The Claude connector (lib/api/mcp.ts): enabled on the server / by the administrator. */
  mcp_available: boolean;
  mcp_enabled: boolean;
};

export type HistoryItem = {
  id: string;
  question: string | null;
  question_type: QuestionType | null;
  status: AssistantStatusCode;
  created_at: string;
  route: Route | null;
  choices: Record<string, string>;
};

export type RunInput = { route: Route; question?: string | null; choices?: Record<string, string> };

export type QueryLogRow = {
  id: string;
  created_at: string;
  signed_in_user_id: string;
  signed_in_user_name: string;
  acting_user_id: string;
  acting_user_name: string;
  channel: string;
  question: string | null;
  /** A QuestionType; for channel "mcp" the Claude connector's tool name. */
  question_type: string | null;
  status: AssistantStatusCode;
  error_code: string | null;
  total_ms: number | null;
  llm_ms: number | null;
  feedback: "up" | "down" | null;
  feedback_note: string | null;
};

export type AssistantStats = {
  questions: number;
  answered_pct: number | null;
  clarify_pct: number | null;
  unsupported_pct: number | null;
  failed_pct: number | null;
  avg_ms: number | null;
  up: number;
  down: number;
};

export type AssistantAdmin = {
  ai_enabled: boolean;
  provider: string;
  model: string;
  base_url_host: string;
  output_mode: string;
  assistant_enabled: boolean;
  healthy: boolean;
  health_detail: string;
  stats_7d: AssistantStats;
};

export type AssistantTest = {
  ok: boolean;
  question: string;
  route: Record<string, unknown> | null;
  ms: number | null;
  health_detail: string;
  error: string | null;
};

export const CHANNEL_LABELS: Record<string, string> = { web: "Ask CRMpulse", email: "Email", mcp: "Claude connector", agent: "AI agents" };

export type QueryLogFilter = {
  channel?: string;
  status?: string;
  question_type?: string;
  user_id?: string;
  date_from?: string;
  date_to?: string;
};

const KEY = ["assistant"] as const;

export function useAssistantStatus() {
  return useQuery({
    queryKey: [...KEY, "status"],
    queryFn: () => api.get<AssistantStatus>("/assistant/status"),
    // Not even asked when the UI is switched off in app-config (docs/AI_ASSISTANT.md 9.2).
    enabled: ASSISTANT_UI_ENABLED,
    staleTime: 60_000,
  });
}

export function useAssistantHistory(enabled = true) {
  return useQuery({
    queryKey: [...KEY, "history"],
    queryFn: () => api.get<HistoryItem[]>("/assistant/history"),
    enabled: ASSISTANT_UI_ENABLED && enabled,
  });
}

export function useAsk() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (question: string) => api.post<AssistantAnswer>("/assistant/ask", { question, channel: "web" }),
    onSettled: () => qc.invalidateQueries({ queryKey: [...KEY, "history"] }),
  });
}

/** Re-runs a stored route with the clarification answers; never calls the model. */
export function useRun() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: RunInput) => api.post<AssistantAnswer>("/assistant/run", { choices: {}, ...input }),
    onSettled: () => qc.invalidateQueries({ queryKey: [...KEY, "history"] }),
  });
}

export function useFeedback() {
  return useMutation({
    mutationFn: ({ id, feedback, note }: { id: string; feedback: "up" | "down"; note?: string }) =>
      api.post<void>(`/assistant/queries/${id}/feedback`, { feedback, note: note || null }),
  });
}

export function useAssistantAdmin() {
  return useQuery({ queryKey: [...KEY, "admin"], queryFn: () => api.get<AssistantAdmin>("/assistant/admin") });
}

export function useUpdateAssistantAdmin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (assistant_enabled: boolean) => api.put<AssistantAdmin>("/assistant/admin", { assistant_enabled }),
    onSuccess: (data) => {
      qc.setQueryData([...KEY, "admin"], data);
      qc.invalidateQueries({ queryKey: [...KEY, "status"] });
      qc.invalidateQueries({ queryKey: ["config"] });
    },
  });
}

export function useTestAssistant() {
  return useMutation({ mutationFn: () => api.post<AssistantTest>("/assistant/admin/test") });
}

export function useAssistantQueries(f: QueryLogFilter, skip: number, limit: number) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v) p.set(k, v);
  p.set("skip", String(skip));
  p.set("limit", String(limit));
  const qs = p.toString();
  return useQuery({
    queryKey: [...KEY, "queries", qs],
    queryFn: () => api.get<Page<QueryLogRow>>(`/assistant/admin/queries?${qs}`),
    placeholderData: keepPreviousData,
  });
}
