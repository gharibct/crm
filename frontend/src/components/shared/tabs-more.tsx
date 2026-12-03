"use client";

import { Check, ChevronDown } from "lucide-react";

import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

/** The "More" pill at the end of the record tab bar (`Tabs variant="pill"` with `more`): a menu of the less-used
 *  tabs. While one of them is open the pill is active and names it ("More · Tasks"). User decision 2026-12-02. */
export function TabsMore<T extends string>({
  tabs,
  active,
  onChange,
}: {
  tabs: { id: T; label: string; count?: number }[];
  active: T;
  onChange: (id: T) => void;
}) {
  const current = tabs.find((t) => t.id === active);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          role="tab"
          aria-selected={!!current}
          aria-haspopup="menu"
          className={cn(
            "inline-flex h-8 min-w-0 flex-[1_1_0] items-center justify-center gap-1.5 rounded-pill px-1.5 text-sm whitespace-nowrap transition-colors",
            current ? "bg-brand font-medium text-white" : "text-ink-muted hover:bg-brand-wash hover:text-ink",
          )}
        >
          {current ? `More · ${current.label}` : "More"}
          <ChevronDown aria-hidden className="size-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        {tabs.map((t) => (
          <DropdownMenuItem key={t.id} onSelect={() => onChange(t.id)}>
            <span className="flex-1">{t.label}</span>
            {t.count !== undefined ? <span className="text-xs text-ink-muted tabular-nums">{t.count}</span> : null}
            {t.id === active ? <Check aria-hidden className="size-4 text-brand" /> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
