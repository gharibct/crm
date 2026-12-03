import { cn } from "@/lib/utils";

// Redesign progress ring: a track, an arc for the share of target reached (capped at a full ring), and the
// percentage in the middle. Colours are theme tokens; pass `toneClassName` (a `text-*` class) for the arc.
export function ProgressRing({
  ratio,
  size = 96,
  toneClassName = "text-forecast-commit",
  label,
  className,
}: {
  ratio: number | null;
  size?: number;
  toneClassName?: string;
  label?: string;
  className?: string;
}) {
  const stroke = 9;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const shown = ratio === null ? 0 : Math.min(Math.max(ratio, 0), 1);
  return (
    <div
      role="img"
      aria-label={ratio === null ? "No target set" : `${Math.round(ratio * 100)}% of target`}
      className={cn("relative inline-flex shrink-0 items-center justify-center", className)}
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className="stroke-bar-track" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - shown)}
          className={cn("stroke-current", toneClassName)}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center leading-tight">
        <span className="text-xl font-bold text-ink tabular-nums">{ratio === null ? "N/A" : `${Math.round(ratio * 100)}%`}</span>
        {label ? <span className="text-2xs text-ink-muted">{label}</span> : null}
      </div>
    </div>
  );
}
