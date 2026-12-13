import { Money } from "@/components/shared/money";
import type { AnswerTile } from "@/lib/api/assistant";
import { cn } from "@/lib/utils";
import { formatValue } from "./format";

/** The answer's headline figures: glass tiles, 2 per row on phones, up to 4 on desktop. */
export function AnswerTiles({ tiles, currency }: { tiles: AnswerTile[]; currency: string }) {
  if (!tiles.length) return null;
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {tiles.map((t) => (
        <div key={t.key} className="min-w-0 rounded-card border border-glass-line bg-glass-card p-4 shadow-card">
          <div className="truncate text-xs text-ink-muted" title={t.label}>
            {t.label}
          </div>
          <div
            className={cn(
              "mt-1 truncate text-2xl font-normal tracking-tight tabular-nums",
              t.tone === "pos" ? "text-success-strong" : t.tone === "neg" ? "text-danger" : "text-ink",
            )}
          >
            {t.format === "money" && typeof t.value === "number" ? (
              <Money amount={t.value} currency={currency} />
            ) : (
              formatValue(t.value, t.format, currency)
            )}
          </div>
          {t.sub ? <div className="mt-1 truncate text-xs text-ink-muted" title={t.sub}>{t.sub}</div> : null}
        </div>
      ))}
    </div>
  );
}
