"use client";

import * as React from "react";
import Link from "next/link";
import { Check, ThumbsDown, ThumbsUp } from "lucide-react";

import { ButtonSpinner } from "@/components/forms/form-primitives";
import { GatedButton } from "@/components/forms/gated-button";
import { StatusBadge } from "@/components/forms/status-badge";
import { Button } from "@/components/ui/button";
import { SUGGESTION_LABELS, useDismissReview, useReviewFeedback, type DealReview, type ReviewSuggestion } from "@/lib/api/agents";
import { formatDayMonYear } from "@/lib/format-date";
import { REPORTING_CURRENCY, formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";
import { useCan } from "@/stores/session";
import { applyHref } from "./review-apply";

// One flagged deal of the weekly review (docs/AI_AGENTS.md 7.2; designed by dev, docs/UI_REDESIGN.md). The owner can
// apply, dismiss and rate; a manager reads.

const CARD = "rounded-card border border-glass-line bg-glass-card p-5 shadow-card backdrop-blur-[var(--blur-card)]";
const EVIDENCE: Record<string, string> = {
  expected_close_date: "Expected close date",
  close_date_moves: "Close date changes",
  days_in_stage: "Days in stage",
  next_step: "Next step",
  next_follow_up_date: "Follow-up date",
  qualification_remarks: "Qualification remarks",
  hold_remarks: "Hold remarks",
  attention_flags: "Attention flags",
  last_activity_date: "Last activity",
  open_tasks: "Open tasks",
  stage_default_probability: "Stage default probability",
  value_usd: "Value",
};

function evidenceLabel(evidence: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(evidence)) return `Activity of ${formatDayMonYear(evidence)}`;
  return EVIDENCE[evidence] ?? (evidence.charAt(0).toUpperCase() + evidence.slice(1)).replaceAll("_", " ");
}

export function DealReviewCard({ review: r, readOnly }: { review: DealReview; readOnly: boolean }) {
  const d = r.deal;
  const facts = [
    d.stage,
    `${d.probability}%`,
    formatMoney(d.value_usd, REPORTING_CURRENCY),
    d.expected_close_date ? `closes ${formatDayMonYear(d.expected_close_date)}` : "no close date",
  ];
  return (
    <article className={cn(CARD, "space-y-4", r.status === "dismissed" && "opacity-70")} aria-label={`${d.code} ${d.name}`}>
      <header className="flex flex-wrap items-start gap-x-3 gap-y-1">
        <div className="min-w-0 flex-1">
          <h3 className="text-md font-semibold text-ink">
            <Link href={`/opportunities/${d.id}`} className="hover:text-link hover:underline">
              {d.name}
            </Link>
          </h3>
          <p className="text-xs text-ink-muted">
            {d.code} · {d.account_name}
          </p>
          <p className="mt-1 text-sm text-ink-body">{facts.join(" · ")}</p>
        </div>
        <StatusBadge value={`${r.risk.charAt(0).toUpperCase()}${r.risk.slice(1)}`} />
      </header>

      <ul className="space-y-1.5">
        {r.reasons.map((x, n) => (
          <li key={n} className="text-sm text-ink">
            {x.text} <span className="text-xs text-ink-muted">({evidenceLabel(x.evidence)})</span>
          </li>
        ))}
      </ul>

      {r.suggestions.length ? (
        <ul className="space-y-2">
          {r.suggestions.map((s, n) => (
            <Suggestion key={n} review={r} suggestion={s} index={n} readOnly={readOnly} />
          ))}
        </ul>
      ) : null}

      {r.status === "dismissed" ? <p className="text-xs text-ink-muted">Dismissed{r.dismiss_reason ? `: ${r.dismiss_reason}` : "."}</p> : null}
      {readOnly ? null : <Answer review={r} />}
    </article>
  );
}

function Suggestion({ review: r, suggestion: s, index, readOnly }: { review: DealReview; suggestion: ReviewSuggestion; index: number; readOnly: boolean }) {
  const canOverride = useCan("opportunity.override_probability");
  const href = applyHref(r, s, index);
  const shown = s.kind === "close_date" || s.kind === "follow_up" ? formatDayMonYear(s.value) : s.proposal;
  const reason = !r.deal.is_open
    ? "This deal is closed."
    : s.kind === "probability" && !canOverride
      ? "Your role can't override the probability."
      : s.kind === "probability" && r.deal.funnel === "L3"
        ? "At L3 the probability is the stage default."
        : null;
  return (
    <li className="flex flex-wrap items-center gap-3 rounded-control bg-brand-wash px-3.5 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="text-sm text-ink">
          <span className="font-medium">{SUGGESTION_LABELS[s.kind]}:</span> {shown}
        </p>
        {s.why ? <p className="text-xs text-ink-muted">{s.why}</p> : null}
      </div>
      {s.applied ? (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-success">
          <Check className="size-3.5" /> Applied
        </span>
      ) : readOnly || !href || r.status === "dismissed" ? null : reason ? (
        <GatedButton variant="outline" size="sm" reason={reason}>
          Apply
        </GatedButton>
      ) : (
        <Button asChild variant="outline" size="sm">
          <Link href={href}>Apply</Link>
        </Button>
      )}
    </li>
  );
}

function Answer({ review: r }: { review: DealReview }) {
  const banner = usePageBanner();
  const dismiss = useDismissReview();
  const feedback = useReviewFeedback();
  const [asking, setAsking] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const onError = (err: Error) => banner.showError(err.message);
  const rate = (value: "up" | "down") => feedback.mutate({ id: r.id, feedback: r.feedback === value ? null : value }, { onError });
  return (
    <footer className="space-y-2 border-t border-line-soft pt-3">
      <div className="flex items-center gap-1">
        {r.status === "new" ? (
          <Button variant="ghost" size="sm" aria-expanded={asking} onClick={() => setAsking((v) => !v)}>
            Dismiss
          </Button>
        ) : null}
        <span className="flex-1" />
        {(["up", "down"] as const).map((v) => (
          <Button
            key={v}
            variant="ghost"
            size="icon-sm"
            title={v === "up" ? "Helpful" : "Not helpful"}
            aria-label={v === "up" ? "Helpful" : "Not helpful"}
            aria-pressed={r.feedback === v}
            className={cn("text-ink-muted", r.feedback === v && (v === "up" ? "text-forecast-commit" : "text-danger"))}
            disabled={feedback.isPending}
            onClick={() => rate(v)}
          >
            {v === "up" ? <ThumbsUp className="size-4" /> : <ThumbsDown className="size-4" />}
          </Button>
        ))}
      </div>
      {asking && r.status === "new" ? (
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            dismiss.mutate({ id: r.id, reason: reason.trim() }, { onSuccess: () => banner.showSuccess(`${r.deal.code} dismissed.`), onError });
          }}
        >
          <label htmlFor={`dismiss-${r.id}`} className="sr-only">
            Why? (optional)
          </label>
          <input
            id={`dismiss-${r.id}`}
            value={reason}
            maxLength={500}
            placeholder="Why? (optional)"
            onChange={(e) => setReason(e.target.value)}
            className="h-9 min-w-0 flex-1 rounded-control border border-field-border bg-field-bg px-3 text-sm text-field-fg outline-none placeholder:text-field-placeholder focus-visible:border-field-focus"
          />
          <Button type="submit" size="sm" disabled={dismiss.isPending}>
            {dismiss.isPending ? <ButtonSpinner /> : null}
            Dismiss
          </Button>
        </form>
      ) : null}
    </footer>
  );
}
