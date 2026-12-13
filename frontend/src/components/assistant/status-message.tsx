import { Ban, CircleAlert, CircleHelp, SearchX } from "lucide-react";

import type { AssistantStatusCode } from "@/lib/api/assistant";
import { ExampleChips } from "./ask-box";

const ICONS: Partial<Record<AssistantStatusCode, typeof Ban>> = {
  unsupported: CircleHelp,
  no_access: Ban,
  no_data: SearchX,
  failed: CircleAlert,
};

/** Not supported / no access / no data / failed: the server's message, and example questions to start from. */
export function StatusMessage({
  status,
  message,
  examples,
  onExample,
  pending,
}: {
  status: AssistantStatusCode;
  message: string | null;
  examples: string[];
  onExample: (q: string) => void;
  pending: boolean;
}) {
  const Icon = ICONS[status] ?? CircleHelp;
  return (
    <div className="space-y-3">
      <div className="flex items-start gap-2.5">
        <Icon className={status === "failed" ? "mt-0.5 size-4 flex-none text-danger" : "mt-0.5 size-4 flex-none text-ink-muted"} aria-hidden />
        <p className="text-sm text-ink">{message ?? "No answer for that question."}</p>
      </div>
      <ExampleChips examples={examples} onPick={onExample} disabled={pending} />
    </div>
  );
}
