import type { Clarify } from "@/lib/api/assistant";

/** The assistant asks back (which account, which year...). Choosing re-runs the same route with the choice; the
 *  server checks the choice against the caller's visibility again. */
export function ClarifyCard({ clarify, onChoose, pending }: { clarify: Clarify; onChoose: (id: string) => void; pending: boolean }) {
  return (
    <div className="space-y-3">
      <p className="text-sm text-ink">{clarify.prompt}</p>
      {clarify.options.length ? (
        <div className="flex flex-wrap gap-2">
          {clarify.options.map((o) => (
            <button
              key={o.id}
              type="button"
              disabled={pending}
              onClick={() => onChoose(o.id)}
              className="flex max-w-full flex-col items-start rounded-control border border-field-border bg-surface px-3 py-2 text-left shadow-card transition-colors hover:border-forecast-commit disabled:opacity-60"
            >
              <span className="text-sm font-medium text-ink">{o.label}</span>
              {o.sub ? <span className="text-xs text-ink-muted">{o.sub}</span> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
