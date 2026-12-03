// Dashed-border "nothing here yet" placeholder — the guard shown in place of
// a form/register when a prerequisite (selected parent record, period, ...)
// isn't met yet. The one canonical markup; don't copy-paste it.
export function EmptyState({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-lg border border-dashed border-line bg-surface-subtle px-4 py-6 text-center text-sm text-ink-muted">
      {children}
    </p>
  );
}
