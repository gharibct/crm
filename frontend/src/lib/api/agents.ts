import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "./client";

// AI agents (docs/AI_AGENTS.md; backend schemas/agents.py).

export type AgentsAdmin = {
  agents_enabled: boolean;
  provider: string;
  model: string;
  mail_enabled: boolean;
  mailbox: string;
  review_schedule: string;
  capture_agent_enabled: boolean;
  review_agent_enabled: boolean;
  email_channel_enabled: boolean;
  /** Of the server process that answered: only the one that polls the mailbox knows. */
  last_poll_at: string | null;
  last_poll_error: string | null;
  stats: AgentStats;
};
export type AgentStats = {
  drafts_open: number;
  drafts_confirmed: number;
  drafts_cancelled: number;
  drafts_expired: number;
  mail_24h: Record<string, number>;
  deals_flagged: number;
  applied_pct: number | null;
  dismissed_pct: number | null;
  last_run: ReviewRun | null;
};
export type AgentSwitch = "capture_agent_enabled" | "review_agent_enabled" | "email_channel_enabled";

// --- capture: text -> a draft the user confirms -----------------------------------------------------------------------

export type DraftEntity =
  | "account"
  | "contact"
  | "lead"
  | "opportunity"
  | "activity"
  | "task"
  | "lead_update"
  | "opportunity_update"
  | "lead_stage"
  | "opportunity_stage";
export type DraftItemStatus = "incomplete" | "ready" | "after_approval" | "saved";
export type CaptureStatus =
  | "active"
  | "awaiting_user"
  | "awaiting_confirmation"
  | "waiting_account_approval"
  | "committed"
  | "cancelled"
  | "expired"
  | "failed";

export const ENTITY_LABELS: Record<DraftEntity, string> = {
  account: "New account",
  contact: "New contact",
  lead: "New lead",
  opportunity: "New opportunity",
  activity: "Activity",
  task: "Task",
  lead_update: "Lead change",
  opportunity_update: "Opportunity change",
  lead_stage: "Lead stage change",
  opportunity_stage: "Opportunity stage change",
};
export const CAPTURE_STATUS_LABELS: Record<CaptureStatus, string> = {
  active: "In progress",
  awaiting_user: "Needs your input",
  awaiting_confirmation: "Ready to confirm",
  waiting_account_approval: "Waiting for account approval",
  committed: "Saved",
  cancelled: "Cancelled",
  expired: "Expired",
  failed: "Failed",
};

export type DraftChoice = { id: string; label: string; sub: string | null };
export type DraftRow = { field: string; label: string; value: string; default: boolean; before: string | null };
export type DraftRecord = { id: string; code: string; name: string; action: "create" | "update" | "transition" | "existing"; pending: boolean };
export type DraftItem = {
  key: string;
  entity: DraftEntity;
  status: DraftItemStatus;
  title: string;
  rows: DraftRow[];
  missing: { field: string; label: string; options: DraftChoice[] }[];
  questions: { field: string; prompt: string; options: DraftChoice[] }[];
  problems: string[];
  warnings: string[];
  record: DraftRecord | null;
  /** The resolved create payload, to prefill the normal form. "item:<key>" stands for another item of the draft. */
  payload: Record<string, unknown>;
};
export type Capture = {
  id: string;
  status: CaptureStatus;
  channel: string;
  title: string;
  message: string | null;
  items: DraftItem[];
  can_confirm: boolean;
  can_reply: boolean;
  expires_at: string;
  created_at: string;
  updated_at: string;
};
export type CaptureContext = { account_code?: string; opportunity_code?: string };

const KEY = ["agents"] as const;
const draftKey = (id: string) => [...KEY, "draft", id] as const;

export function useDrafts(enabled = true) {
  return useQuery({ queryKey: [...KEY, "drafts"], queryFn: () => api.get<Capture[]>("/agents/drafts"), enabled });
}

/** One draft. `initial`: the card just returned by an action, so opening it doesn't load it again. */
export function useDraft(id: string | undefined, initial?: Capture) {
  return useQuery({
    queryKey: draftKey(id ?? ""),
    queryFn: () => api.get<Capture>(`/agents/drafts/${id}`),
    enabled: !!id,
    initialData: initial,
    staleTime: initial ? 60_000 : 0,
  });
}

/** Every draft action returns the whole card; the draft and the My drafts list follow it. */
function useCaptureMutation<T>(call: (input: T) => Promise<Capture>, savesRecords = false) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: call,
    onSuccess: (card) => {
      qc.setQueryData(draftKey(card.id), card);
      // Saved records can show on any screen (lists, dashboards, record pages).
      if (savesRecords) void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== KEY[0] });
      void qc.invalidateQueries({ queryKey: [...KEY, "drafts"] });
    },
  });
}

export const useCapture = () =>
  useCaptureMutation((body: { text: string; conversation_id?: string; context?: CaptureContext }) => api.post<Capture>("/agents/capture", body));
export const useConfirmCapture = () => useCaptureMutation((id: string) => api.post<Capture>(`/agents/capture/${id}/confirm`), true);
export const useCancelCapture = () => useCaptureMutation((id: string) => api.post<Capture>(`/agents/capture/${id}/cancel`));
export const useChooseCapture = () =>
  useCaptureMutation(({ id, ...body }: { id: string; item_key: string; field: string; option_id: string }) =>
    api.post<Capture>(`/agents/capture/${id}/choose`, body),
  );
export const useDraftItemSaved = () =>
  useCaptureMutation(({ id, item_key, record_id }: { id: string; item_key: string; record_id: string }) =>
    api.post<Capture>(`/agents/drafts/${id}/items/${item_key}/committed`, { record_id }),
  );

// --- weekly review ----------------------------------------------------------------------------------------------------

export type ReviewRun = {
  id: string;
  started_at: string;
  finished_at: string | null;
  status: "running" | "done" | "failed";
  owner_id: string | null;
  owners: number | null;
  deals: number | null;
  error: string | null;
};
export type ReviewRisk = "none" | "low" | "medium" | "high";
export type SuggestionKind = "close_date" | "probability" | "stage" | "next_step" | "follow_up" | "other";
export type ReviewSuggestion = { kind: SuggestionKind; proposal: string; value: string; why: string; applied: boolean };
export type DealReview = {
  id: string;
  /** The deal as it is now. */
  deal: {
    id: string;
    code: string;
    name: string;
    account_name: string;
    stage: string;
    funnel: string | null;
    probability: number;
    value_usd: number;
    expected_close_date: string | null;
    next_step: string | null;
    is_open: boolean;
  };
  owner_id: string;
  owner_name: string;
  risk: ReviewRisk;
  reasons: { text: string; evidence: string }[];
  suggestions: ReviewSuggestion[];
  confidence: string | null;
  status: "new" | "applied" | "dismissed";
  dismiss_reason: string | null;
  feedback: "up" | "down" | null;
};
export type Reviews = { run: ReviewRun | null; runs: ReviewRun[]; reviewed: number; items: DealReview[] };
export type Commentary = { run_id: string; headline: string; sections: { title: string; text: string }[]; fallback: boolean };

export const SUGGESTION_LABELS: Record<SuggestionKind, string> = {
  close_date: "Expected close date",
  probability: "Probability",
  stage: "Stage",
  next_step: "Next step",
  follow_up: "Follow-up date",
  other: "Suggestion",
};

const reviewKey = [...KEY, "review"] as const;
const runQuery = (run: string) => `run=${encodeURIComponent(run)}`;

export function useReviews(run: string, team: boolean) {
  return useQuery({
    queryKey: [...reviewKey, team ? "team" : "mine", run],
    queryFn: () => api.get<Reviews>(`/agents/reviews${team ? "/team" : ""}?${runQuery(run)}`),
  });
}

export function useCommentary(run: string) {
  return useQuery({ queryKey: [...reviewKey, "commentary", run], queryFn: () => api.get<Commentary | null>(`/agents/commentary?${runQuery(run)}`) });
}

function useReviewMutation<T>(call: (input: T) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: call, onSuccess: () => qc.invalidateQueries({ queryKey: reviewKey }) });
}

export const useDismissReview = () =>
  useReviewMutation(({ id, reason }: { id: string; reason: string }) => api.post(`/agents/reviews/${id}/dismiss`, { reason: reason || null }));
export const useReviewFeedback = () =>
  useReviewMutation(({ id, feedback }: { id: string; feedback: "up" | "down" | null }) => api.post(`/agents/reviews/${id}/feedback`, { feedback }));
export const useSuggestionApplied = () =>
  useReviewMutation(({ id, suggestion }: { id: string; suggestion: number }) => api.post(`/agents/reviews/${id}/applied`, { suggestion }));

// --- administration ---------------------------------------------------------------------------------------------------

export function useAgentsAdmin() {
  return useQuery({
    queryKey: [...KEY, "admin"],
    queryFn: () => api.get<AgentsAdmin>("/agents/admin"),
    // A review runs for minutes: show when it is finished.
    refetchInterval: (q) => (q.state.data?.stats.last_run?.status === "running" ? 10_000 : false),
  });
}

export function useRunReview() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ownerId: string | null) => api.post<ReviewRun>("/agents/admin/review/run", { owner_id: ownerId }),
    onSuccess: () => qc.invalidateQueries({ queryKey: [...KEY, "admin"] }),
  });
}

export type ConversationLogRow = {
  id: string;
  created_at: string;
  updated_at: string;
  user_name: string;
  channel: string;
  status: CaptureStatus;
  turns: number;
  items: DraftEntity[];
  saved: string[];
};

export function useConversationLog(filters: { status: string; channel: string; user_id: string }, skip: number, limit: number) {
  const params = new URLSearchParams({ skip: String(skip), limit: String(limit) });
  for (const [k, v] of Object.entries(filters)) if (v) params.set(k, v);
  return useQuery({
    queryKey: [...KEY, "admin", "conversations", filters, skip, limit],
    queryFn: () => api.get<{ items: ConversationLogRow[]; total: number }>(`/agents/admin/conversations?${params}`),
  });
}

export function useUpdateAgentsAdmin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Partial<Record<AgentSwitch, boolean>>) => api.put<AgentsAdmin>("/agents/admin", body),
    onSuccess: (data) => qc.setQueryData([...KEY, "admin"], data),
  });
}
