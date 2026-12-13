"use client";

import * as React from "react";
import Link from "next/link";

import { EmptyState } from "@/components/forms/empty-state";
import { Card, LoadingState, PageShell, ScreenState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { useAssistantAvailable } from "@/hooks/use-assistant-available";
import { useCan } from "@/stores/session";
import { usePageBanner } from "@/stores/page-banner";
import { AnswerCard, AnswerSkeleton } from "./answer-card";
import { AskBox } from "./ask-box";
import { RecentQuestions } from "./recent-questions";
import { UNAVAILABLE, useConversation } from "./use-conversation";

const CRUMBS = [{ label: "Dashboards" }, { label: "Ask CRMpulse" }];

/** Ask CRMpulse (docs/AI_ASSISTANT.md 9.3; designed by dev, docs/UI_REDESIGN.md): ask a question in plain words and
 *  get the figures from the same services as the screens, within your own visibility. Answers of this visit stack
 *  newest first; recent questions (server history) sit in the right rail, or below on smaller screens. */
export function AssistantView() {
  const { available, status } = useAssistantAvailable();
  const isAdmin = useCan("admin.config");
  const banner = usePageBanner();
  const chat = useConversation();
  const unhealthy = available && status.data?.healthy === false;

  // The model server doesn't answer: say so once, and keep the box usable (it may be back by the next question).
  React.useEffect(() => {
    if (unhealthy) banner.showWarning(UNAVAILABLE);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per unhealthy status, not per banner change
  }, [unhealthy]);

  if (status.isPending)
    return (
      <ScreenState>
        <LoadingState />
      </ScreenState>
    );
  if (status.isError)
    return (
      <ScreenState>
        <QueryErrorState error={status.error} onRetry={() => status.refetch()} />
      </ScreenState>
    );

  if (!available)
    return (
      <PageShell crumbs={CRUMBS} title="Ask CRMpulse">
        <EmptyState>
          Ask CRMpulse is not switched on.
          {isAdmin ? (
            <>
              {" "}
              Switch it on in{" "}
              <Link href="/admin" className="font-medium text-forecast-commit underline-offset-2 hover:underline">
                Administration → AI assistant
              </Link>
              .
            </>
          ) : null}
        </EmptyState>
      </PageShell>
    );

  const s = status.data;
  const recent = (
    <RecentQuestions
      pending={chat.pending}
      onAskAgain={chat.submit}
      onRerun={(h) => h.route && chat.rerun({ route: h.route, question: h.question, choices: h.choices })}
    />
  );
  return (
    <PageShell
      crumbs={CRUMBS}
      title="Ask CRMpulse"
      subtitle="Ask about sales, pipeline, targets, leads or accounts. Answers use the same figures as the screens and only what you can see."
    >
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-4">
          <Card>
            <AskBox
              autoFocus
              onAsk={chat.submit}
              pending={chat.pending}
              maxChars={s.max_question_chars}
              examples={s.examples}
              error={chat.fieldError}
              onClearError={chat.clearFieldError}
            />
          </Card>
          {chat.pending ? <AnswerSkeleton /> : null}
          {chat.entries.map((e) => (
            <AnswerCard
              key={e.key}
              answer={e.answer}
              pending={chat.pending}
              onAsk={chat.submit}
              onChoose={(param, id) => chat.choose(e, param, id)}
            />
          ))}
          <details className="rounded-card border border-glass-line bg-glass-card shadow-card xl:hidden">
            <summary className="cursor-pointer px-5 py-3.5 text-md font-semibold text-ink">Recent questions</summary>
            <div className="px-3 pb-3">{recent}</div>
          </details>
        </div>
        <aside className="hidden xl:block">
          <Card title="Recent questions" bodyClassName="p-2" className="sticky top-6">
            {recent}
          </Card>
        </aside>
      </div>
    </PageShell>
  );
}
