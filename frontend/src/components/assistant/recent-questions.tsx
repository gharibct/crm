"use client";

import { RotateCcw } from "lucide-react";

import { EmptyState } from "@/components/forms/empty-state";
import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { QUESTION_TYPE_LABELS, useAssistantHistory, type HistoryItem } from "@/lib/api/assistant";
import { formatTimeAgo } from "@/lib/format-date";

/** The last 20 questions (server history). A click shows the answer again from the stored route without calling the
 *  model; "Ask again" sends the text through the model once more. */
export function RecentQuestions({
  onRerun,
  onAskAgain,
  pending,
}: {
  onRerun: (item: HistoryItem) => void;
  onAskAgain: (question: string) => void;
  pending: boolean;
}) {
  const history = useAssistantHistory();
  if (history.isPending) return <LoadingState />;
  if (history.isError) return <QueryErrorState error={history.error} onRetry={() => history.refetch()} className="py-8" />;
  const items = history.data.filter((h) => h.question);
  if (!items.length) return <EmptyState>Your questions will be listed here.</EmptyState>;
  return (
    <ul className="divide-y divide-line-soft">
      {items.map((h) => (
        <li key={h.id} className="flex items-start gap-1 py-1">
          <button
            type="button"
            disabled={pending || !h.route}
            title={h.route ? "Show the answer again" : "This question can only be asked again"}
            onClick={() => onRerun(h)}
            className="min-w-0 flex-1 rounded-control px-2 py-1.5 text-left hover:bg-brand-wash disabled:cursor-default disabled:hover:bg-transparent"
          >
            <span className="line-clamp-2 text-sm text-ink">{h.question}</span>
            <span className="text-xs text-ink-muted">
              {h.question_type ? `${QUESTION_TYPE_LABELS[h.question_type]} · ` : ""}
              {formatTimeAgo(h.created_at)}
            </span>
          </button>
          <button
            type="button"
            disabled={pending}
            title="Ask again"
            aria-label={`Ask again: ${h.question}`}
            onClick={() => onAskAgain(h.question!)}
            className="mt-1 grid size-7 flex-none place-items-center rounded-control text-ink-muted hover:bg-brand-wash hover:text-ink disabled:opacity-60"
          >
            <RotateCcw className="size-3.5" />
          </button>
        </li>
      ))}
    </ul>
  );
}
