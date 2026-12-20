"use client";

import * as React from "react";
import { ArrowUp } from "lucide-react";

import { ButtonSpinner } from "@/components/forms/form-primitives";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";

const PLACEHOLDER = "Ask about sales, pipeline, targets, leads or accounts…";
const CAPTURE_PLACEHOLDER = "Ask a question, or say what to record (a call, a new lead, a deal change)…";

/** The question box: grows to 3 lines, Enter asks, Shift+Enter starts a new line. Ask is never disabled for an empty
 *  question (CLAUDE.md: the warn toast and an inline error say why); it is disabled only while a question is being
 *  answered. Example chips fill the box and ask straight away. */
export function ExampleChips({ examples, onPick, disabled }: { examples: string[]; onPick: (q: string) => void; disabled?: boolean }) {
  if (!examples.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {examples.map((q) => (
        <button
          key={q}
          type="button"
          disabled={disabled}
          onClick={() => onPick(q)}
          className="rounded-pill border border-glass-line bg-glass px-3 py-1.5 text-xs text-ink-body shadow-card transition-colors hover:border-forecast-commit hover:text-ink disabled:opacity-60"
        >
          {q}
        </button>
      ))}
    </div>
  );
}

export function AskBox({
  onAsk,
  pending,
  maxChars,
  examples,
  error,
  onClearError,
  autoFocus,
  canCapture = false,
}: {
  onAsk: (question: string) => void;
  pending: boolean;
  maxChars: number;
  examples: string[];
  error?: string | null;
  onClearError?: () => void;
  autoFocus?: boolean;
  /** The box also takes text to record (docs/AI_AGENTS.md 6.7). */
  canCapture?: boolean;
}) {
  const banner = usePageBanner();
  const [text, setText] = React.useState("");
  const [localError, setLocalError] = React.useState<string | null>(null);
  const ref = React.useRef<HTMLTextAreaElement>(null);
  const shown = localError ?? error ?? null;

  // Grow with the text up to 3 lines.
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);

  const send = (question: string) => {
    const q = question.trim();
    if (!q) {
      const msg = "Type a question first.";
      setLocalError(msg);
      banner.showWarning(msg);
      ref.current?.focus();
      return;
    }
    if (q.length > maxChars) {
      const msg = `Keep the question under ${maxChars} characters.`;
      setLocalError(msg);
      banner.showWarning(msg);
      return;
    }
    setLocalError(null);
    onAsk(q);
  };

  const near = text.length > maxChars * 0.8;
  return (
    <div className="space-y-3">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send(text);
        }}
        className="flex items-end gap-2"
      >
        <div className="min-w-0 flex-1">
          <label htmlFor="assistant-question" className="sr-only">
            Your question
          </label>
          <textarea
            id="assistant-question"
            ref={ref}
            rows={1}
            value={text}
            autoFocus={autoFocus}
            placeholder={canCapture ? CAPTURE_PLACEHOLDER : PLACEHOLDER}
            aria-invalid={shown ? true : undefined}
            aria-describedby={shown ? "assistant-question-error" : undefined}
            onChange={(e) => {
              setText(e.target.value);
              if (shown) {
                setLocalError(null);
                onClearError?.();
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                if (!pending) send(text);
              }
            }}
            className={cn(
              "block max-h-[5.25rem] min-h-11 w-full resize-none overflow-y-auto rounded-lg border border-field-border bg-field-bg px-3.5 py-2.5 text-sm text-field-fg outline-none placeholder:text-field-placeholder hover:border-field-hover-border focus-visible:border-field-focus focus-visible:bg-surface focus-visible:ring-3 focus-visible:ring-ring/50",
              shown && "border-field-invalid ring-3 ring-destructive/20",
            )}
          />
        </div>
        <Button type="submit" disabled={pending} className="h-11">
          {pending ? <ButtonSpinner /> : <ArrowUp className="size-4" />}
          Ask
        </Button>
      </form>
      <div className="flex items-start justify-between gap-3">
        {shown ? (
          <p id="assistant-question-error" className="text-xs font-medium text-danger">
            {shown}
          </p>
        ) : (
          <span />
        )}
        {near ? (
          <span className={cn("text-xs tabular-nums", text.length > maxChars ? "text-danger" : "text-ink-muted")}>
            {text.length} / {maxChars}
          </span>
        ) : null}
      </div>
      <ExampleChips
        examples={examples}
        disabled={pending}
        onPick={(q) => {
          setText(q);
          send(q);
        }}
      />
    </div>
  );
}
