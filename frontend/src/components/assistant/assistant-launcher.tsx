"use client";

import * as React from "react";
import Link from "next/link";
import { Sparkles } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useAssistantAvailable } from "@/hooks/use-assistant-available";
import { cn } from "@/lib/utils";
import { AnswerCard, AnswerSkeleton } from "./answer-card";
import { AskBox } from "./ask-box";
import { boxLimit, useConversation } from "./use-conversation";

/** Quick ask (docs/AI_ASSISTANT.md 9.4): a sparkle button in the sidebar foot and Ctrl+K / ⌘K open a right drawer
 *  with the ask box and the latest answer. It never asks or suggests anything by itself (CLAUDE.md AI rule). */
export function AssistantLauncher({ rail = false }: { rail?: boolean }) {
  const { available } = useAssistantAvailable();
  const [open, setOpen] = React.useState(false);

  React.useEffect(() => {
    if (!available) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [available]);

  if (!available) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Ask CRMpulse (Ctrl+K)"
        title="Ask CRMpulse (Ctrl+K)"
        className={cn(
          "relative flex w-full items-center gap-2.5 rounded-control px-3 py-2.5 text-sm text-nav-fg transition-colors hover:bg-nav-hover",
          rail && "justify-center px-0",
        )}
      >
        <Sparkles className="size-4 shrink-0" />
        {rail ? null : (
          <>
            <span className="truncate">Quick ask</span>
            <kbd className="ml-auto rounded-sm border border-line px-1.5 text-2xs text-ink-muted">Ctrl K</kbd>
          </>
        )}
      </button>
      {open ? <QuickAsk onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function QuickAsk({ onClose }: { onClose: () => void }) {
  const { status } = useAssistantAvailable();
  const chat = useConversation();
  const latest = chat.entries[0];
  const s = status.data;
  return (
    <Sheet open onOpenChange={(o) => (o ? undefined : onClose())}>
      <SheetContent className="lg:w-[40%]">
        <SheetHeader>
          <SheetTitle>Ask CRMpulse</SheetTitle>
          <SheetDescription>Figures from the same screens you use, within what you can see.</SheetDescription>
        </SheetHeader>
        <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4">
          <AskBox
            autoFocus
            onAsk={chat.submit}
            pending={chat.pending}
            maxChars={boxLimit(s)}
            canCapture={s?.can_capture}
            examples={latest ? [] : (s?.examples ?? []).slice(0, 4)}
            error={chat.fieldError}
            onClearError={chat.clearFieldError}
          />
          {chat.pending ? <AnswerSkeleton /> : null}
          {latest && !chat.pending ? (
            <AnswerCard
              answer={latest.answer}
              pending={chat.pending}
              onAsk={chat.submit}
              onChoose={(param, id) => chat.choose(latest, param, id)}
            />
          ) : null}
        </div>
        <div className="flex justify-end border-t border-line px-6 py-3">
          {/* The answers are in the full page's recent questions (server history), not carried in a store. */}
          <Button asChild variant="outline" size="sm" onClick={onClose}>
            <Link href="/assistant">Open full page</Link>
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
