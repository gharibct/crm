"use client";

import { useAssistantStatus } from "@/lib/api/assistant";

/** Whether the weekly review shows in the menu: AGENTS_ENABLED, the Administration switch and the agent.review
 *  permission, combined by the server (docs/AI_AGENTS.md section 3). */
export function useReviewAvailable(): boolean {
  return !!useAssistantStatus().data?.can_review;
}
