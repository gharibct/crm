"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

export type UrlFilter = Record<string, string>;

/** A flat filter kept in the URL so every view is shareable, every dashboard drill-down
 *  is just a link and "back" returns to the originating filters. Empty values are dropped. */
export function useUrlFilter(defaults: UrlFilter = {}) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const key = params.toString();

  const filter = React.useMemo<UrlFilter>(() => {
    const parsed = Object.fromEntries(new URLSearchParams(key).entries());
    return { ...defaults, ...parsed };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- defaults are static per screen
  }, [key]);

  const setFilter = React.useCallback(
    (next: UrlFilter) => {
      const p = new URLSearchParams();
      for (const [k, v] of Object.entries(next)) if (v) p.set(k, v);
      const s = p.toString();
      router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
    },
    [pathname, router]
  );

  const patch = React.useCallback((changes: UrlFilter) => setFilter({ ...filter, ...changes }), [filter, setFilter]);

  return { filter, setFilter, patch };
}

/** Flat filter -> backend query string. `cls` holds comma-joined '<classification>:<value>' pairs
 *  and is sent as repeated `cls=` params. UI-only keys are skipped. */
export function toQuery(f: UrlFilter, skip: readonly string[] = ["view", "open", "tab"]): URLSearchParams {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) {
    if (!v || skip.includes(k)) continue;
    if (k === "cls") for (const pair of v.split(",")) p.append("cls", pair);
    else p.set(k, v);
  }
  return p;
}

export function hrefWith(path: string, f: UrlFilter): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `${path}?${s}` : path;
}

/** The explicit "[All]" choice for a filter that has a launch default (e.g. Engagement = Active): an empty value
 *  would fall back to the default, so "All" is kept in the URL as this value and never sent to the API. */
export const FILTER_ALL = "all";

/** The URL filter as the API takes it: `FILTER_ALL` on any of `keys` means no condition. */
export function withoutAll(f: UrlFilter, keys: readonly string[]): UrlFilter {
  return Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v === FILTER_ALL && keys.includes(k) ? "" : v]));
}
