import { Check } from "lucide-react";

import type { StageArrow } from "@/components/shared/stage-arrow-bar";
import { cn } from "@/lib/utils";

// Record stage steps (UX redesign `.steps2`): numbered dots with the stage names under them and one progress
// bar that fills to the centre of the current step. Passed = check on a soft fill, current = midnight dot with
// a halo, closed lost = "×". Display only: stage changes go through Change stage (Stage history).

export function StageSteps({ stages, currentId, className }: { stages: StageArrow[]; currentId: string; className?: string }) {
  const n = stages.length;
  if (!n) return null;
  const cur = stages.findIndex((s) => s.id === currentId);
  const current = stages[cur];
  const won = current?.stageType === "won";
  const lost = current?.stageType === "lost";
  const fill = won ? 100 : cur < 0 ? 0 : ((cur + 0.5) / n) * 100;
  return (
    <div className={cn("px-6 pt-5 pb-2", className)}>
      <ol aria-label="Stages" className="grid list-none" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
        {stages.map((s, i) => {
          const state = lost && i === cur ? "lost" : won || (cur >= 0 && i < cur) ? "done" : i === cur ? "cur" : "todo";
          return (
            <li
              key={s.id}
              aria-current={state === "cur" ? "step" : undefined}
              title={`${s.name}${s.funnelCode ? ` · ${s.funnelCode}` : ""}`}
              className="flex min-w-0 flex-col items-center gap-2 px-1 text-center"
            >
              <span
                className={cn(
                  "grid size-7 place-items-center rounded-full border-[1.5px] text-xs font-semibold tabular-nums",
                  state === "done" && "border-transparent bg-info-soft text-forecast-commit",
                  state === "cur" && "border-brand bg-brand text-white shadow-[0_0_0_4px_var(--color-info-soft)]",
                  state === "lost" && "border-transparent bg-bar-gross text-sm text-ink-muted",
                  state === "todo" && "border-table-header-border bg-surface text-ink-muted",
                )}
              >
                {state === "done" ? <Check className="size-3.5" strokeWidth={2.6} aria-hidden /> : state === "lost" ? "×" : i + 1}
              </span>
              <span
                className={cn(
                  "text-xs leading-[1.35]",
                  state === "cur" || state === "lost" ? "font-semibold text-ink" : state === "done" ? "text-ink-body" : "text-ink-muted",
                )}
              >
                {s.name}
              </span>
            </li>
          );
        })}
      </ol>
      <div className="relative mt-4 h-1 overflow-hidden rounded-2xs bg-bar-track">
        <i
          className={cn("absolute inset-y-0 left-0 rounded-2xs", lost ? "bg-forecast-pipeline" : "bg-linear-to-r from-forecast-best to-forecast-commit")}
          style={{ width: `${fill.toFixed(1)}%` }}
        />
      </div>
    </div>
  );
}
