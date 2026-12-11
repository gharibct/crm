import { Check } from "lucide-react";

import type { ConfigBundle, SubStage } from "@/lib/api/config";
import { stagesOf } from "@/lib/api/config";
import { cn } from "@/lib/utils";

// Compact stage bar (redesign 2026-11): only the current Main Status's sub-stages, as
// small chevrons. Passed stages are tinted, the current one is solid (green when won,
// orange when lost) and wider, later ones are grey. It only shows the stage: changing
// it stays with the Change stage action, which writes Stage history.

export type StageArrow = {
  id: string;
  name: string;
  funnelCode?: string | null;
  stageType?: SubStage["stage_type"];
};

const NOTCH = 10; // px: depth of the chevron point

function clipPath(first: boolean) {
  const body = `0 0, calc(100% - ${NOTCH}px) 0, 100% 50%, calc(100% - ${NOTCH}px) 100%, 0 100%`;
  return `polygon(${body}${first ? "" : `, ${NOTCH}px 50%`})`;
}

export function StageArrowBar({
  stages,
  currentId,
  className,
}: {
  stages: StageArrow[];
  currentId: string;
  className?: string;
}) {
  const currentIndex = stages.findIndex((s) => s.id === currentId);
  return (
    <ol aria-label="Stage" className={cn("flex min-w-0 list-none", className)}>
      {stages.map((s, i) => {
        const current = i === currentIndex;
        const done = currentIndex >= 0 && i < currentIndex;
        const tone = current
          ? s.stageType === "won"
            ? "bg-stage-won text-white font-bold"
            : s.stageType === "lost"
              ? "bg-stage-lost text-white font-bold"
              : "bg-stage-current text-white font-bold"
          : done
            ? "bg-stage-done-bg text-stage-done-fg font-semibold"
            : "bg-stage-todo-bg text-stage-todo-fg font-medium";
        const state = current ? "current" : done ? "done" : "not reached";
        return (
          <li
            key={s.id}
            aria-current={current ? "step" : undefined}
            title={`${s.name}${s.funnelCode ? ` · ${s.funnelCode}` : ""} (${state})`}
            style={{ clipPath: clipPath(i === 0) }}
            className={cn(
              "flex h-8 min-w-0 items-center justify-center text-xs whitespace-nowrap",
              current ? "flex-[1.4_1_0]" : "flex-[1_1_0]",
              i === 0 ? "pr-3.5 pl-2.5" : "-ml-1.5 pr-3.5 pl-4.5",
              tone
            )}
          >
            {done ? <Check className="mr-1 size-3 flex-none" strokeWidth={3.2} aria-hidden /> : null}
            <span className="truncate">{s.name}</span>
            <span className="sr-only">, {state}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** The arrows for an opportunity: the active sub-stages of its stage flow (`flowId`, null = the default) in their
 *  configured order. Opportunity ends in one closed slot: Closed Won while open, or
 *  whichever closed stage the record is in (Closed Won – Extension, Closed Lost). */
export function stageArrowsFor(cfg: ConfigBundle | undefined, current: SubStage | undefined, flowId: string | null): StageArrow[] {
  if (!cfg || !current) return [];
  const all = stagesOf(cfg, current.main_status, { includeInactive: true, flowId })
    .filter((s) => s.is_active || s.id === current.id)
    .sort((a, b) => a.sort_order - b.sort_order);
  const open = all.filter((s) => s.stage_type === "open");
  const closed = current.stage_type === "open" ? all.find((s) => s.stage_type === "won") : current;
  return [...open, ...(closed ? [closed] : [])].map((s) => ({
    id: s.id,
    name: s.name,
    funnelCode: s.funnel_code,
    stageType: s.stage_type,
  }));
}
