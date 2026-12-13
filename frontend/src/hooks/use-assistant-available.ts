"use client";

import { useAssistantStatus } from "@/lib/api/assistant";
import { ASSISTANT_UI_ENABLED } from "@/lib/app-config";
import { useCan } from "@/stores/session";

/** The one place that combines Ask CRMpulse's four switches (docs/AI_ASSISTANT.md 4, 9.2): the UI flag in
 *  app-config, AI_ENABLED on the server, the Administration switch and the assistant.ask permission. Health is not
 *  part of it: an unhealthy model server shows a banner on the page but keeps the assistant visible. */
export function useAssistantAvailable() {
  const canAsk = useCan("assistant.ask");
  const status = useAssistantStatus();
  const s = status.data;
  const available = ASSISTANT_UI_ENABLED && canAsk && !!s && s.available && s.enabled && s.can_ask;
  return { available, status };
}
