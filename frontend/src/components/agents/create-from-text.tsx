"use client";

import * as React from "react";
import { Sparkles } from "lucide-react";

import { ButtonSpinner } from "@/components/forms/form-primitives";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { useCaptureAvailable } from "@/hooks/use-capture-available";
import { useCapture, type Capture, type CaptureContext } from "@/lib/api/agents";
import { useAssistantStatus } from "@/lib/api/assistant";
import { ApiError } from "@/lib/api/client";
import { usePageBanner } from "@/stores/page-banner";
import { AnswerSkeleton } from "@/components/assistant/answer-card";
import { CaptureCard } from "./draft-card";

/** "Create from text" (docs/AI_AGENTS.md 6.7): paste an email or meeting notes, get a draft to confirm. Hidden while
 *  the capture agent is off or not allowed for this user, like the rest of the assistant. `context`: the record the
 *  button is on, used when the text doesn't name one. */
export function CreateFromTextButton({ context, label }: { context?: CaptureContext; label?: string }) {
  const available = useCaptureAvailable();
  const [open, setOpen] = React.useState(false);
  if (!available) return null;
  return (
    <>
      <Button variant="outline" size="lg" onClick={() => setOpen(true)}>
        <Sparkles className="size-4" /> Create from text
      </Button>
      {open ? <CaptureSheet context={context} label={label} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function CaptureSheet({ context, label, onClose }: { context?: CaptureContext; label?: string; onClose: () => void }) {
  const status = useAssistantStatus();
  const capture = useCapture();
  const banner = usePageBanner();
  const [text, setText] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [draft, setDraft] = React.useState<Capture | null>(null);
  const max = status.data?.max_capture_chars ?? 0;

  const fail = (message: string) => {
    setError(message);
    banner.showWarning(message);
  };
  const submit = () => {
    const t = text.trim();
    if (!t) return fail("Type or paste what should be recorded.");
    if (max && t.length > max) return fail(`Keep the text under ${max.toLocaleString("en-US")} characters.`);
    capture.mutate(
      { text: t, context },
      { onSuccess: setDraft, onError: (err) => fail(err instanceof ApiError ? err.message : "Could not read the text.") },
    );
  };

  return (
    <Sheet open onOpenChange={(o) => (o ? undefined : onClose())}>
      <SheetContent className="lg:w-[46%]">
        <SheetHeader>
          <SheetTitle>Create from text</SheetTitle>
          <SheetDescription>
            {label ? `For ${label}. ` : ""}Paste an email or your notes. You get a draft to check; nothing is saved until you confirm.
          </SheetDescription>
        </SheetHeader>
        <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4">
          {draft ? (
            <CaptureCard draft={draft} />
          ) : (
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                submit();
              }}
            >
              <label htmlFor="capture-text" className="text-sm font-medium text-ink">
                What happened, or what should be recorded?
              </label>
              <Textarea
                id="capture-text"
                autoFocus
                rows={8}
                value={text}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? "capture-text-error" : undefined}
                placeholder="e.g. Met the CIO of Gulf National Bank today. They want a cloud migration, about USD 250k, closing in March. Next step: send the proposal by Friday."
                onChange={(e) => {
                  setText(e.target.value);
                  setError(null);
                }}
              />
              {error ? (
                <p id="capture-text-error" className="text-xs font-medium text-danger">
                  {error}
                </p>
              ) : null}
              <div className="flex justify-end">
                <Button type="submit" disabled={capture.isPending}>
                  {capture.isPending ? <ButtonSpinner /> : <Sparkles className="size-4" />}
                  Prepare draft
                </Button>
              </div>
            </form>
          )}
          {capture.isPending ? <AnswerSkeleton label="Reading the text…" /> : null}
        </div>
        {draft ? (
          <div className="flex justify-end border-t border-line px-6 py-3">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setDraft(null);
                setText("");
              }}
            >
              New text
            </Button>
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
