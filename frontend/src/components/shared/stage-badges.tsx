import type { FunnelCode, MainStatus, StageType } from "@/lib/api/config";
import { cn } from "@/lib/utils";

// Status labels for Opportunities (redesign 2026-11): one pill per Main Status,
// recoloured green / orange once the record is closed won / lost, plus sub-stage and
// funnel-code pills. Every list, card and detail header uses these so the same stage
// always looks the same.

const PILL = "inline-flex h-5 items-center rounded-sm px-[7px] text-2xs font-semibold tracking-[.01em] whitespace-nowrap";

const MAIN_TONE: Record<MainStatus, string> = {
  Lead: "bg-status-lead-bg text-status-lead-fg",
  Opportunity: "bg-status-opportunity-bg text-status-opportunity-fg",
};
const WON = "bg-status-won-bg text-status-won-fg";
const LOST = "bg-status-lost-bg text-status-lost-fg";

/** Main Status label. `stageType` is the current sub-stage's type: a closed record
 *  reads "Won" / "Lost" instead of "Opportunity". */
export function MainStatusBadge({
  status,
  stageType = "open",
  className,
}: {
  status: MainStatus;
  stageType?: StageType;
  className?: string;
}) {
  const tone = stageType === "won" ? WON : stageType === "lost" ? LOST : MAIN_TONE[status];
  const label = stageType === "won" ? "Won" : stageType === "lost" ? "Lost" : status;
  return <span className={cn(PILL, tone, className)}>{label}</span>;
}

/** Sub-stage name. Open stages are neutral (the Main Status pill carries the colour);
 *  closed stages take the won / lost tone. */
export function SubStageBadge({
  name,
  stageType = "open",
  className,
}: {
  name: string;
  stageType?: StageType;
  className?: string;
}) {
  const tone =
    stageType === "won" ? WON : stageType === "lost" ? LOST : "bg-surface text-ink ring-1 ring-line font-medium";
  return <span className={cn(PILL, tone, className)}>{name}</span>;
}

/** Funnel code (L3 / L2 / L1 / L0 / L0-X / Lost). Nothing for Prospect and Lead stages. */
export function FunnelCodeBadge({ code, className }: { code: FunnelCode | "Hold" | null | undefined; className?: string }) {
  if (!code) return null;
  const tone = code === "L0" || code === "L0-X" ? WON : code === "Lost" ? LOST : code === "Hold" ? "rounded-pill bg-warning-soft text-warning" : "rounded-pill bg-ice text-forecast-commit"; // redesign `.code`
  return (
    <span title="Funnel code" className={cn(PILL, "tabular-nums", tone, className)}>
      {code}
    </span>
  );
}
