"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowUpRight, Copy, Sparkles, ThumbsDown, ThumbsUp } from "lucide-react";

import { Button } from "@/components/ui/button";
import { QUESTION_TYPE_LABELS, useFeedback, type AssistantAnswer } from "@/lib/api/assistant";
import { formatTime } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";
import { AnswerChart } from "./answer-chart";
import { AnswerTable } from "./answer-table";
import { AnswerTiles } from "./answer-tiles";
import { CaptureCard } from "@/components/agents/draft-card";
import { ClarifyCard } from "./clarify-card";
import { StatusMessage } from "./status-message";

const CARD = "rounded-card border border-glass-line bg-glass-card p-5 shadow-card backdrop-blur-[var(--blur-card)]";

/** One answer (docs/AI_ASSISTANT.md 9.3): the question, what it was understood as, the summary, tiles, charts, the
 *  rows behind it, and Open in CRMpulse / Copy / feedback. Clarify and the no-answer statuses use the same card. */
export function AnswerCard({
  answer,
  pending,
  onChoose,
  onAsk,
}: {
  answer: AssistantAnswer;
  pending: boolean;
  onChoose: (param: string, id: string) => void;
  onAsk: (question: string) => void;
}) {
  const a = answer;
  const currency = a.reporting_currency;
  if (a.status === "capture" && a.capture) return <CaptureCard draft={a.capture} />;
  const type = a.title ?? (a.question_type ? QUESTION_TYPE_LABELS[a.question_type] : null);
  return (
    <article className={cn(CARD, "space-y-4")} aria-label={a.question ? `Answer to: ${a.question}` : "Answer"}>
      <header className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs text-ink-muted">
        {a.question ? <span className="min-w-0 truncate text-sm text-ink-body" title={a.question}>“{a.question}”</span> : null}
        {type ? <span>· {type}</span> : null}
        <span>· {formatTime(a.generated_at)}</span>
      </header>

      {a.filters.length ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-medium text-ink-body">Understood as</span>
          {a.filters.map((f) => (
            <span key={f.key} title={f.label} className="inline-flex h-6 items-center rounded-pill bg-brand-wash px-2.5 text-xs text-ink">
              {f.value}
            </span>
          ))}
        </div>
      ) : null}

      {a.status === "answered" ? (
        <>
          {a.summary ? <p className="text-md text-ink">{a.summary}</p> : null}
          {a.message ? <p className="text-xs text-ink-muted">{a.message}</p> : null}
          <AnswerTiles tiles={a.tiles} currency={currency} />
          {a.charts.length ? (
            <div className="grid gap-4 lg:grid-cols-2">
              {a.charts.slice(0, 2).map((c) => (
                <AnswerChart key={c.id} chart={c} currency={currency} />
              ))}
            </div>
          ) : null}
          {a.table ? <AnswerTable table={a.table} currency={currency} /> : null}
        </>
      ) : a.status === "clarify" && a.clarify ? (
        <ClarifyCard clarify={a.clarify} pending={pending} onChoose={(id) => onChoose(a.clarify!.param, id)} />
      ) : (
        <StatusMessage status={a.status} message={a.message} examples={a.examples} onExample={onAsk} pending={pending} />
      )}

      <AnswerFooter answer={a} />
    </article>
  );
}

function AnswerFooter({ answer }: { answer: AssistantAnswer }) {
  const banner = usePageBanner();
  const feedback = useFeedback();
  const [sent, setSent] = React.useState<"up" | "down" | null>(null);
  const [noting, setNoting] = React.useState(false);
  const [note, setNote] = React.useState("");

  const send = (value: "up" | "down", text?: string) =>
    feedback.mutate(
      { id: answer.query_id, feedback: value, note: text },
      {
        onSuccess: () => {
          setSent(value);
          setNoting(false);
          banner.showSuccess("Thanks for the feedback.");
        },
        onError: () => banner.showError("Could not save the feedback."),
      },
    );

  const copy = async () => {
    const lines = [answer.summary ?? answer.message ?? "", ...answer.filters.map((f) => `${f.label}: ${f.value}`)];
    try {
      await navigator.clipboard.writeText(lines.filter(Boolean).join("\n"));
      banner.showSuccess("Summary copied.");
    } catch {
      banner.showError("Could not copy the summary.");
    }
  };

  const icon = "text-ink-muted hover:text-ink";
  return (
    <footer className="space-y-2 border-t border-line-soft pt-3">
      <div className="flex flex-wrap items-center gap-2">
        {answer.link ? (
          <Button asChild variant="outline" size="sm">
            <Link href={answer.link.href}>
              {answer.link.label}
              <ArrowUpRight className="size-3.5" />
            </Link>
          </Button>
        ) : null}
        <span className="flex-1" />
        {answer.summary ? (
          <Button variant="ghost" size="icon-sm" className={icon} title="Copy summary" aria-label="Copy summary" onClick={copy}>
            <Copy className="size-4" />
          </Button>
        ) : null}
        <Button
          variant="ghost"
          size="icon-sm"
          title="Helpful"
          aria-label="Helpful"
          aria-pressed={sent === "up"}
          className={cn(icon, sent === "up" && "text-forecast-commit")}
          disabled={feedback.isPending}
          onClick={() => send("up")}
        >
          <ThumbsUp className="size-4" />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          title="Not helpful"
          aria-label="Not helpful"
          aria-pressed={sent === "down"}
          className={cn(icon, sent === "down" && "text-danger")}
          disabled={feedback.isPending}
          onClick={() => setNoting((v) => !v)}
        >
          <ThumbsDown className="size-4" />
        </Button>
      </div>
      {noting ? (
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            send("down", note.trim());
          }}
        >
          <label htmlFor={`note-${answer.query_id}`} className="sr-only">
            What was wrong? (optional)
          </label>
          <input
            id={`note-${answer.query_id}`}
            value={note}
            maxLength={1000}
            onChange={(e) => setNote(e.target.value)}
            placeholder="What was wrong? (optional)"
            className="h-9 min-w-0 flex-1 rounded-control border border-field-border bg-field-bg px-3 text-sm text-field-fg outline-none placeholder:text-field-placeholder focus-visible:border-field-focus"
          />
          <Button type="submit" size="sm" disabled={feedback.isPending}>
            Send
          </Button>
        </form>
      ) : null}
    </footer>
  );
}

/** Shown while a question is being answered (typically 1–5 s). */
export function AnswerSkeleton({ label = "Working out your question…" }: { label?: string }) {
  return (
    <div className={cn(CARD, "space-y-4")} aria-live="polite" aria-busy="true">
      <div className="flex items-center gap-2 text-sm text-ink-muted">
        <Sparkles className="size-4 animate-pulse text-forecast-commit" aria-hidden />
        {label}
      </div>
      <div className="h-4 w-2/3 animate-pulse rounded-pill bg-brand-wash" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-20 animate-pulse rounded-card bg-brand-wash" />
        ))}
      </div>
    </div>
  );
}
