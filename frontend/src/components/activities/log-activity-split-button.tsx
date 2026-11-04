"use client";

import { ChevronDown, ListTodo, Plus } from "lucide-react";

import { GatedButton } from "@/components/forms/gated-button";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { lookupsOf, useConfig } from "@/lib/api/config";
import { cn } from "@/lib/utils";
import { activityTypeStyle } from "./activity-type-style";

// The Log activity split button: the main part opens the shared drawer, the chevron picks the
// activity type first (configured types, so a renamed or new type shows up here), and
// optionally "Task" (account page, review item 10).

export function LogActivitySplitButton({
  reason = null,
  onLog,
  onTask,
  variant = "default",
}: {
  /** Why logging is unavailable (e.g. account not Approved); disables both parts. */
  reason?: string | null;
  onLog: (typeId?: string) => void;
  onTask?: () => void;
  variant?: "default" | "outline";
}) {
  const cfg = useConfig().data;
  const types = lookupsOf(cfg, "ACTIVITY_TYPE");
  const outline = variant === "outline";
  return (
    <div className="flex">
      <GatedButton
        reason={reason}
        size="lg"
        variant={variant}
        className={cn("rounded-r-none", outline && "border-brand text-brand")}
        onClick={() => onLog()}
      >
        <Plus className="size-4" /> Log activity
      </GatedButton>
      <DropdownMenu>
        <DropdownMenuTrigger asChild disabled={!!reason}>
          <Button
            size="icon-lg"
            variant={variant}
            aria-label="Choose activity type"
            disabled={!!reason}
            className={cn("rounded-l-none", outline ? "border-l-0 border-brand text-brand" : "border-l border-l-brand-divider")}
          >
            <ChevronDown className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          {types.map((t) => {
            const { Icon, tile } = activityTypeStyle(t.label);
            return (
              <DropdownMenuItem key={t.id} onSelect={() => onLog(t.id)}>
                <span className={cn("flex size-6.5 items-center justify-center rounded-md", tile)} aria-hidden>
                  <Icon className="size-3.5" />
                </span>
                {t.label}
              </DropdownMenuItem>
            );
          })}
          {onTask ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={onTask}>
                <span className="flex size-6.5 items-center justify-center rounded-md bg-line-soft text-ink-body" aria-hidden>
                  <ListTodo className="size-3.5" />
                </span>
                Task
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
