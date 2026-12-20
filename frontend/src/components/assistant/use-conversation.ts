"use client";

import * as React from "react";

import { ApiError } from "@/lib/api/client";
import { useAsk, useAssistantStatus, useRun, type AssistantAnswer, type AssistantStatus, type RunInput } from "@/lib/api/assistant";
import { usePageBanner } from "@/stores/page-banner";

export const UNAVAILABLE = "Assistant is temporarily unavailable. Try again shortly.";
const RATE_LIMITED = "Too many questions in a minute. Try again shortly.";

/** How long the text in the box may be: a question, or a longer text to record. */
export const boxLimit = (s: AssistantStatus | undefined) => (s?.can_capture ? Math.max(s.max_capture_chars, s.max_question_chars) : (s?.max_question_chars ?? 500));

/** One answer in the stream, with the clarification answers given so far (sent again on the next /run). */
export type Entry = { key: string; answer: AssistantAnswer; choices: Record<string, string> };

let seq = 0;

/** The answers of this visit, newest first, kept in component state (server history is /history), and the ask /
 *  run / choose actions shared by the page and the quick-ask panel. Errors become the documented messages: 429 a warn
 *  toast, 503 the "temporarily unavailable" banner, 422 an inline field error (returned to the ask box). */
export function useConversation() {
  const [entries, setEntries] = React.useState<Entry[]>([]);
  const [fieldError, setFieldError] = React.useState<string | null>(null);
  const ask = useAsk();
  const run = useRun();
  const status = useAssistantStatus();
  const banner = usePageBanner();

  const onError = React.useCallback(
    (err: unknown) => {
      if (err instanceof ApiError) {
        if (err.status === 429) return banner.showWarning(err.code === "CAPTURE_RATE_LIMIT" ? err.message : RATE_LIMITED);
        if (err.status === 503) {
          if (err.code === "ASSISTANT_OFF") void status.refetch();
          return banner.showWarning(err.code === "ASSISTANT_OFF" ? err.message : UNAVAILABLE);
        }
        if (err.status === 422 && /^(QUESTION|TEXT)_/.test(err.code ?? "")) {
          setFieldError(err.message);
          return banner.showWarning(err.message);
        }
      }
      banner.showError(err instanceof Error ? err.message : "Could not get an answer.");
    },
    [banner, status],
  );

  const add = (answer: AssistantAnswer, choices: Record<string, string>, replace?: string) =>
    setEntries((list) => {
      const entry = { key: `a${++seq}`, answer, choices };
      return replace ? list.map((e) => (e.key === replace ? entry : e)) : [entry, ...list];
    });

  const submit = (question: string) => {
    setFieldError(null);
    ask.mutate(question, { onSuccess: (answer) => add(answer, {}), onError });
  };

  const rerun = (input: RunInput) =>
    run.mutate(input, { onSuccess: (answer) => add(answer, input.choices ?? {}), onError });

  /** A clarification answered: the card is replaced by the answer (or by the next question back). */
  const choose = (entry: Entry, param: string, id: string) => {
    const route = entry.answer.route;
    if (!route) return;
    const choices = { ...entry.choices, [param]: id };
    run.mutate(
      { route, question: entry.answer.question, choices },
      { onSuccess: (answer) => add(answer, choices, entry.key), onError },
    );
  };

  return {
    entries,
    pending: ask.isPending || run.isPending,
    fieldError,
    clearFieldError: () => setFieldError(null),
    submit,
    rerun,
    choose,
  };
}
