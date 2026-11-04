"use client";

import type { AccountSummary } from "@/lib/api/accounts";
import type { UrlFilter } from "@/hooks/use-url-filter";
import { cn } from "@/lib/utils";

// Review item 2: group cards over the Accounts list. Each card sets the three filters it owns
// (lifecycle, strategic, attention) and clears the others; counts come from /accounts/summary,
// which applies every other filter but not the cards' own, so the numbers don't collapse to 0
// when a card is selected.

export type AccountGroup = keyof AccountSummary["cards"];

const OWN = { lifecycle_status: "", is_strategic: "", attention: "" };

export const GROUP_FILTERS: Record<AccountGroup, UrlFilter> = {
  all: OWN,
  customers: { ...OWN, lifecycle_status: "Customer" },
  prospects: { ...OWN, lifecycle_status: "Prospect" },
  strategic: { ...OWN, is_strategic: "true" },
  attention: { ...OWN, attention: "true" },
};

const GROUPS: { key: AccountGroup; label: string; sub: string }[] = [
  { key: "all", label: "All accounts", sub: "Prospects and customers" },
  { key: "customers", label: "Customers", sub: "Won business or confirmed orders" },
  { key: "prospects", label: "Prospects", sub: "No open lead or opportunity" },
  { key: "strategic", label: "Strategic", sub: "Flagged by sales leadership" },
  { key: "attention", label: "Need attention", sub: "Approvals, draft orders, quiet accounts" },
];

/** The card whose filters exactly match the current ones; "" when, e.g., Lifecycle = Lead. */
export function activeGroup(f: UrlFilter): AccountGroup | "" {
  return GROUPS.find((g) => Object.entries(GROUP_FILTERS[g.key]).every(([k, v]) => (f[k] ?? "") === v))?.key ?? "";
}

export function AccountGroupCards({
  cards,
  value,
  onChange,
}: {
  cards: AccountSummary["cards"] | undefined;
  value: AccountGroup | "";
  onChange: (group: AccountGroup) => void;
}) {
  return (
    <div role="tablist" aria-label="Account groups" className="mb-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-5" aria-busy={!cards || undefined}>
      {GROUPS.map((g) => {
        const on = value === g.key;
        const warn = g.key === "attention" && !!cards?.attention;
        return (
          <button
            key={g.key}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onChange(g.key)}
            className={cn(
              "flex flex-col gap-0.5 rounded-xl border px-3.5 py-3 text-left transition-colors",
              on ? "border-2 border-brand bg-surface" : warn ? "border-warning-border bg-warning-wash hover:border-warning-strong" : "border-line bg-surface hover:border-field-hover-border"
            )}
          >
            <span className="text-[13px] font-semibold text-ink">{g.label}</span>
            <span className={cn("text-[22px] leading-tight font-bold tabular-nums", warn ? "text-warning-strong" : "text-ink")}>{cards ? cards[g.key] : "–"}</span>
            <span className="truncate text-xs text-ink-muted" title={g.sub}>{g.sub}</span>
          </button>
        );
      })}
    </div>
  );
}
