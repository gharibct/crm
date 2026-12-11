"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";

// Sales Insights "Choose filters": which filter groups the left panel shows and in what order, remembered per
// user (keyed by user id) in this browser. A group with an active filter is always shown, so nothing is hidden
// that narrows the figures.

/** Left out of the panel until the user adds them in Choose filters (user decision 2026-12-11): Month, Geography,
 *  Salesperson, Manager, SBU and Vertical, plus Account, Lead source and Business category. Classifications by code. */
export const OPTIONAL_GROUPS = ["month", "geography", "owner", "manager", "account", "lead_source", "business_category"];
export const OPTIONAL_CLASSIFICATIONS = ["SBU", "VERTICAL"];

type GroupInfo = { key: string; code: string | null };
const optional = (g: GroupInfo) => OPTIONAL_GROUPS.includes(g.key) || (!!g.code && OPTIONAL_CLASSIFICATIONS.includes(g.code));

type LayoutState = {
  layouts: Record<string, string[]>;
  setLayout: (userId: string, groups: string[]) => void;
  resetLayout: (userId: string) => void;
};

export const useAnalysisLayout = create<LayoutState>()(
  persist(
    (set) => ({
      layouts: {},
      setLayout: (userId, groups) => set((s) => ({ layouts: { ...s.layouts, [userId]: groups } })),
      resetLayout: (userId) =>
        set((s) => {
          const next = { ...s.layouts };
          delete next[userId];
          return { layouts: next };
        }),
    }),
    // v2: the defaults changed on 2026-12-11; earlier choices start again from them.
    { name: "crm-analysis-layout-v2" },
  ),
);

/** The groups to show, in order: the user's choice (a group added later, e.g. a new classification, waits unticked
 *  in Choose filters), or every group not optional. */
export function visibleGroups(all: GroupInfo[], chosen: string[] | undefined): string[] {
  if (!chosen) return all.filter((g) => !optional(g)).map((g) => g.key);
  const keys = all.map((g) => g.key);
  return chosen.filter((k) => keys.includes(k));
}
