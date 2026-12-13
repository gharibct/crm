"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";

// Sales / Lead Insights "Choose filters": which filter groups the left panel shows and in what order, remembered per
// user and page (keyed by user id, `leadLayoutKey` for Lead Insights) in this browser. A group with an active filter is always shown, so nothing is hidden
// that narrows the figures.

/** Sales Insights: left out of the panel until the user adds them in Choose filters (user decision 2026-12-11): Month, Geography,
 *  Salesperson, Manager, SBU and Vertical, plus Account, Lead source and Business category. Classifications by code. */
export const OPTIONAL_GROUPS = ["month", "geography", "owner", "manager", "account", "lead_source", "business_category"];
export const OPTIONAL_CLASSIFICATIONS = ["SBU", "VERTICAL"];

/** Lead Insights: only Month waits in Choose filters (user decision 2026-12-13). */
export const LEAD_OPTIONAL_GROUPS = ["month"];
export const leadLayoutKey = (userId: string) => `${userId}:leads`;

type GroupInfo = { key: string; code: string | null };
const optional = (g: GroupInfo, keys: readonly string[]) =>
  keys.includes(g.key) || (!!g.code && OPTIONAL_CLASSIFICATIONS.includes(g.code));

type LayoutState = {
  layouts: Record<string, string[]>;
  setLayout: (key: string, groups: string[]) => void;
  resetLayout: (key: string) => void;
};

export const useAnalysisLayout = create<LayoutState>()(
  persist(
    (set) => ({
      layouts: {},
      setLayout: (key, groups) => set((s) => ({ layouts: { ...s.layouts, [key]: groups } })),
      resetLayout: (key) =>
        set((s) => {
          const next = { ...s.layouts };
          delete next[key];
          return { layouts: next };
        }),
    }),
    // v2: the defaults changed on 2026-12-11; earlier choices start again from them.
    { name: "crm-analysis-layout-v2" },
  ),
);

/** The groups to show, in order: the user's choice (a group added later, e.g. a new classification, waits unticked
 *  in Choose filters), or every group not in the page's `optionalKeys`. */
export function visibleGroups(
  all: GroupInfo[],
  chosen: string[] | undefined,
  optionalKeys: readonly string[] = OPTIONAL_GROUPS,
): string[] {
  if (!chosen) return all.filter((g) => !optional(g, optionalKeys)).map((g) => g.key);
  const keys = all.map((g) => g.key);
  return chosen.filter((k) => keys.includes(k));
}
