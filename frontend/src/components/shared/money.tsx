import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

// Redesign money figure: the unit (K, M, B, Cr, L) sits on the baseline at half the number's size,
// grey, 2px from the number. Wrap `<Money>` in an element that sets the number's font size; the unit
// scales from it. Non-numeric results ("N/A") render as is.
const FORMATTED = /^(-?[^\d-]*[\d.,]+)\s?(K|M|B|Cr|L)$/;

export function Money({
  amount,
  currency,
  className,
}: {
  amount: number | null | undefined;
  currency?: string;
  className?: string;
}) {
  const text = formatMoney(amount, currency);
  const m = FORMATTED.exec(text);
  if (!m) return <span className={className}>{text}</span>;
  return (
    <span className={cn("tabular-nums", className)}>
      {m[1]}
      <span className="ml-0.5 align-baseline text-[0.5em] font-semibold text-ink-muted">{m[2]}</span>
    </span>
  );
}
