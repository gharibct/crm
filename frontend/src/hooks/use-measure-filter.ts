"use client";

import * as React from "react";

import type { Measure } from "@/lib/api/analytics";
import { useUrlFilter, type UrlFilter } from "./use-url-filter";

const NONE: readonly string[] = [];

/** Sales / Revenue Pipeline and Performance have no Manager / Owner filter (user decision 2026-12-11): they always
 *  cover everyone in the caller's visibility. */
export const NO_PEOPLE: readonly string[] = ["owner_id", "manager_id"];

/** The URL filter of a Sales Analysis / Revenue Analysis page: the page's route fixes the measure (decision
 *  2026-12-11), so `measure` is added to every query and never written to the URL. `ignore`: keys the page has no
 *  control for, dropped so an old link can't apply a filter the user can't see or clear. */
export function useMeasureFilter(measure: Measure, ignore: readonly string[] = NONE) {
  const { filter: urlFilter, setFilter: setUrlFilter } = useUrlFilter();
  const filter = React.useMemo<UrlFilter>(
    () => ({ ...Object.fromEntries(Object.entries(urlFilter).filter(([k]) => !ignore.includes(k))), measure }),
    [urlFilter, measure, ignore]
  );
  const setFilter = React.useCallback(
    (next: UrlFilter) => setUrlFilter(Object.fromEntries(Object.entries(next).filter(([k]) => k !== "measure"))),
    [setUrlFilter]
  );
  const patch = React.useCallback((changes: UrlFilter) => setFilter({ ...filter, ...changes }), [filter, setFilter]);
  return { filter, setFilter, patch };
}
