import type { DraftPrefill } from "@/components/agents/draft-prefill";
import { useSuggestionApplied, type DealReview, type ReviewSuggestion, type SuggestionKind } from "@/lib/api/agents";
import { usePageBanner } from "@/stores/page-banner";

// "Apply" on a weekly review suggestion (docs/AI_AGENTS.md 7.2): the opportunity's own form opens with the proposal
// filled in, the user saves as always, and only then the review remembers it. The address carries the proposal.

const FIELDS: Partial<Record<SuggestionKind, string>> = {
  close_date: "expected_close_date",
  probability: "probability",
  next_step: "next_step",
  follow_up: "next_follow_up_date",
};

export type ReviewRef = { review?: string; suggestion?: string; field?: string; value?: string };

/** Where Apply leads; null for advice that is not one field. */
export function applyHref(r: DealReview, s: ReviewSuggestion, index: number): string | null {
  const ref = new URLSearchParams({ review: r.id, suggestion: String(index) });
  if (s.kind === "stage") {
    ref.set("action", "change-stage");
    ref.set("stage", s.value);
    return `/opportunities/${r.deal.id}?${ref}`;
  }
  const field = FIELDS[s.kind];
  if (!field) return null;
  ref.set("field", field);
  ref.set("value", s.value);
  return `/opportunities/${r.deal.id}/edit?${ref}`;
}

/** What to do once the form is saved, and for the edit form the value to start with. */
export function useReviewPrefill(source: ReviewRef | undefined): DraftPrefill | undefined {
  const applied = useSuggestionApplied();
  const banner = usePageBanner();
  if (!source?.review) return undefined;
  const { review, field, value } = source;
  return {
    values: field && value && Object.values(FIELDS).includes(field) ? { [field]: value } : {},
    onSaved: () =>
      applied.mutate(
        { id: review, suggestion: Number(source.suggestion ?? 0) },
        { onError: () => banner.showWarning("Saved, but the weekly review still lists the suggestion.") },
      ),
  };
}
