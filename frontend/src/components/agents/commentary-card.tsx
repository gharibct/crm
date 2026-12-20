"use client";

import { Card, LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { useCommentary } from "@/lib/api/agents";

/** The manager's weekly commentary (docs/AI_AGENTS.md 7.1): written by the model from this week's changes only, or by a
 *  template when its figures did not check out. */
export function CommentaryCard({ run }: { run: string }) {
  const query = useCommentary(run);
  if (query.isPending) return <LoadingState />;
  if (query.isError) return <QueryErrorState error={query.error} onRetry={() => query.refetch()} />;
  const c = query.data;
  if (!c) return null;
  return (
    <Card title="This week in your team" subtitle={c.fallback ? "Summary of the figures." : "Written by AI from the changes in CRMpulse. Check before you quote it."}>
      <p className="text-md text-ink">{c.headline}</p>
      <div className="mt-4 grid gap-x-8 gap-y-4 lg:grid-cols-2">
        {c.sections.map((s, n) => (
          <section key={n}>
            <h3 className="text-sm font-semibold text-ink">{s.title}</h3>
            <p className="mt-1 text-sm whitespace-pre-line text-ink-body">{s.text}</p>
          </section>
        ))}
      </div>
    </Card>
  );
}
