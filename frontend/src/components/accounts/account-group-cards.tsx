"use client";

import type { AccountSummary } from "@/lib/api/accounts";
import type { UrlFilter } from "@/hooks/use-url-filter";
import { ScopeTiles } from "@/components/shared/scope-tiles";

// Scope tiles over the Accounts list (UX blue-glass redesign, accounts.html): four tiles in one tinted card.
// Each tile sets the two filters it owns (lifecycle, strategic) and clears the others; counts come
// from /accounts/summary, which applies every other filter but not the tiles' own, so the numbers don't collapse
// to 0 when a tile is selected.

export type AccountGroup = keyof AccountSummary["cards"];

// lifecycle "all" (not ""): the list keeps "all" explicit so the Lifecycle chip reads "All" (account-list-filters).
const OWN = { lifecycle_status: "all", is_strategic: "" };

export const GROUP_FILTERS: Record<AccountGroup, UrlFilter> = {
  all: OWN,
  customers: { ...OWN, lifecycle_status: "Customer" },
  prospects: { ...OWN, lifecycle_status: "Prospect" },
  strategic: { ...OWN, is_strategic: "true" },
};

const GROUPS: { key: AccountGroup; label: string; sub: string }[] = [
  { key: "all", label: "All accounts", sub: "Prospects and customers" },
  { key: "customers", label: "Customers", sub: "Won business or confirmed orders" },
  { key: "prospects", label: "Prospects", sub: "No open lead or opportunity" },
  { key: "strategic", label: "Strategic", sub: "Flagged by sales leadership" },
];

/** The tile whose filters exactly match the current ones; "" when, e.g., Lifecycle = Lead. */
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
    <ScopeTiles
      label="Account scope"
      tiles={GROUPS.map((g) => ({ ...g, count: cards?.[g.key] }))}
      value={value}
      onChange={onChange}
    />
  );
}
