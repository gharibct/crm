import { cn } from "@/lib/utils";

const R = 62;
const C = 2 * Math.PI * R;

/** The redesign's sky ring card: light sky gradient with faint concentric rings (kept off the ring itself). */
export const RING_CARD =
  "relative isolate flex min-w-0 flex-col overflow-hidden rounded-card border border-glass-line bg-ring-card p-5 shadow-card sm:p-6";

/** Progress ring: 60 ticks, a track and the share of target reached (capped at a full ring), the % in the
 *  middle; `expected` (0–1) marks where the period's pace says we should be. */
export function RingGauge({
  ratio,
  caption,
  expected,
  expectedTip,
  label,
}: {
  ratio: number | null;
  caption: string;
  expected?: number | null;
  expectedTip?: string;
  label: string;
}) {
  const p = ratio == null ? null : Math.round(ratio * 100);
  const frac = ratio == null ? 0 : Math.min(Math.max(ratio, 0), 1);
  const ea = expected != null ? Math.min(expected, 1) * 2 * Math.PI - Math.PI / 2 : null;
  return (
    <div role="img" aria-label={label} className="relative m-auto size-44">
      <span
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-1/2 -z-10 size-[560px] -translate-1/2 rounded-full bg-rings"
        style={{ maskImage: "var(--mask-rings)", WebkitMaskImage: "var(--mask-rings)" }}
      />
      <svg viewBox="0 0 180 180" className="size-full overflow-visible">
        <g strokeWidth={2} strokeLinecap="round">
          {Array.from({ length: 60 }, (_, i) => {
            const a = (i / 60) * 2 * Math.PI - Math.PI / 2;
            return (
              <line
                key={i}
                x1={90 + 76 * Math.cos(a)}
                y1={90 + 76 * Math.sin(a)}
                x2={90 + 84 * Math.cos(a)}
                y2={90 + 84 * Math.sin(a)}
                className={i / 60 < frac ? "stroke-ring-blue" : "stroke-ring-blue/15"}
              />
            );
          })}
        </g>
        <circle cx={90} cy={90} r={R} fill="none" strokeWidth={10} className="stroke-surface/90" />
        <circle
          cx={90}
          cy={90}
          r={R}
          fill="none"
          strokeWidth={10}
          strokeLinecap="round"
          strokeDasharray={`${(C * frac).toFixed(1)} ${C.toFixed(1)}`}
          transform="rotate(-90 90 90)"
          className="stroke-forecast-commit transition-[stroke-dasharray] duration-500"
        />
        {ea != null ? (
          <circle
            cx={90 + R * Math.cos(ea)}
            cy={90 + R * Math.sin(ea)}
            r={5}
            strokeWidth={2.5}
            className="cursor-help fill-surface stroke-brand"
          >
            {expectedTip ? <title>{expectedTip}</title> : null}
          </circle>
        ) : null}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        <b className="text-4xl leading-none font-normal tracking-[-.03em] text-ink tabular-nums">{p == null ? "N/A" : `${p}%`}</b>
        <span className={cn("mt-1.5 max-w-28 text-xs text-ink-muted")}>{caption}</span>
      </div>
    </div>
  );
}
