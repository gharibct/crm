"use client";

import { useAssistantStatus } from "@/lib/api/assistant";
import { ASSISTANT_UI_ENABLED } from "@/lib/app-config";

/** Whether this user can create records from text: AGENTS_ENABLED, the Administration switch and the agent.capture
 *  permission, combined by the server (docs/AI_AGENTS.md section 3). */
export function useCaptureAvailable(): boolean {
  const status = useAssistantStatus();
  return ASSISTANT_UI_ENABLED && !!status.data?.can_capture;
}
