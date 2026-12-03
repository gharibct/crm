import type { AttentionFlag, DealRow } from "@/lib/api/analytics";

// Why an open record needs attention, as pills (Home). The server sets the flags (backend
// opportunities.attention_flags); this only labels them.
const PILL = "inline-block rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap";

function flagPill(flag: AttentionFlag, row: DealRow): [string, string] {
  switch (flag) {
    case "no_next_step":
      return ["No next step", "bg-warning-wash text-attention-fg"];
    case "past_close":
      return ["Close date passed", "bg-danger-soft text-danger"];
    case "stale_stage":
      return [`${row.days_in_stage} days in ${row.funnel_code ?? "stage"}`, "bg-warning-soft text-warning"];
    case "long_open":
      return [`Open ${row.days_open} days`, "bg-line-soft text-ink-body"];
  }
}

export function AttentionFlags({ row }: { row: DealRow }) {
  return (
    <span className="flex flex-wrap gap-1.5">
      {row.attention_flags.map((flag) => {
        const [label, tone] = flagPill(flag, row);
        return (
          <span key={flag} className={`${PILL} ${tone}`}>
            {label}
          </span>
        );
      })}
    </span>
  );
}
