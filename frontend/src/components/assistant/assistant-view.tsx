"use client";

import * as React from "react";
import Link from "next/link";

import { EmptyState } from "@/components/forms/empty-state";
import { Card, LoadingState, PageShell, ScreenState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { useAssistantAvailable } from "@/hooks/use-assistant-available";
import { useCaptureAvailable } from "@/hooks/use-capture-available";
import { useDraft } from "@/lib/api/agents";
import { useCan } from "@/stores/session";
import { usePageBanner } from "@/stores/page-banner";
import { AnswerCard, AnswerSkeleton } from "./answer-card";
import { AskBox } from "./ask-box";
import { CaptureCard } from "@/components/agents/draft-card";
import { CreateFromTextButton } from "@/components/agents/create-from-text";
import { MyDrafts } from "@/components/agents/my-drafts";
import { RecentQuestions } from "./recent-questions";
import { UNAVAILABLE, boxLimit, useConversation } from "./use-conversation";

const CRUMBS = [{ label: "Dashboards" }, { label: "Ask CRMpulse" }];

/** Ask CRMpulse (docs/AI_ASSISTANT.md 9.3; designed by dev, docs/UI_REDESIGN.md): ask a question in plain words and
 *  get the figures from the same services as the screens, within your own visibility. Answers of this visit stack
 *  newest first; recent questions (server history) and My drafts (the capture agent) sit in the right rail, or below
 *  on smaller screens. `draftId`: a draft opened from a notification or an email (/assistant?draft=<id>). */
export function AssistantView({ draftId }: { draftId?: string }) {
  const { available, status } = useAssistantAvailable();
  const isAdmin = useCan("admin.config");
  const banner = usePageBanner();
  const chat = useConversation();
  const canCapture = useCaptureAvailable();
  const [opened, setOpened] = React.useState(draftId ?? null);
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

  const drafts = canCapture ? <MyDrafts onOpen={setOpened} /> : null;
  const openDraft = canCapture && opened ? <OpenDraft key={opened} id={opened} /> : null;

  // The agents have their own switches: someone may record from text without being able to ask questions.
  if (!available && canCapture)
    return (
      <PageShell crumbs={CRUMBS} title="Ask CRMpulse" subtitle="Create records from an email or your notes. Nothing is saved until you confirm." actions={<CreateFromTextButton />}>
        <div className="space-y-4">
          {openDraft}
          <Card title="My drafts" bodyClassName="p-2">
            {drafts}
          </Card>
        </div>
      </PageShell>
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
              maxChars={boxLimit(s)}
              canCapture={s.can_capture}
              examples={s.examples}
              error={chat.fieldError}
              onClearError={chat.clearFieldError}
            />
          </Card>
          {chat.pending ? <AnswerSkeleton /> : null}
          {openDraft}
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
          {drafts ? (
            <details className="rounded-card border border-glass-line bg-glass-card shadow-card xl:hidden">
              <summary className="cursor-pointer px-5 py-3.5 text-md font-semibold text-ink">My drafts</summary>
              <div className="px-3 pb-3">{drafts}</div>
            </details>
          ) : null}
        </div>
        <aside className="hidden xl:block">
          <div className="sticky top-6 space-y-4">
            {drafts ? (
              <Card title="My drafts" bodyClassName="p-2">
                {drafts}
              </Card>
            ) : null}
            <Card title="Recent questions" bodyClassName="p-2">
              {recent}
            </Card>
          </div>
        </aside>
      </div>
    </PageShell>
  );
}

function OpenDraft({ id }: { id: string }) {
  const draft = useDraft(id);
  if (draft.isPending) return <AnswerSkeleton label="Opening the draft…" />;
  if (draft.isError) return <QueryErrorState error={draft.error} onRetry={() => draft.refetch()} />;
  return <CaptureCard draft={draft.data} />;
}
