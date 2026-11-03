"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { filterToParams, paramsToFilter, type OppFilter } from "@/lib/api/opportunities";

/** The opportunity filter lives in the URL so every view is shareable and every
 *  drill-down is just a link. `extra` keeps non-filter params (e.g. view=board). */
export function useOppFilter(defaults: Partial<OppFilter> = {}, extraKeys: readonly string[] = []) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const key = params.toString();

  const filter = React.useMemo<OppFilter>(() => {
    const parsed = paramsToFilter(new URLSearchParams(key));
    // A default applies only while the URL says nothing about that key.
    const merged: OppFilter = { ...defaults, ...parsed, dims: { ...(defaults.dims ?? {}), ...parsed.dims } };
    return merged;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- defaults are static per screen
  }, [key]);

  const extras = React.useMemo(() => {
    const p = new URLSearchParams(key);
    return Object.fromEntries(extraKeys.map((k) => [k, p.get(k) ?? ""])) as Record<string, string>;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- extraKeys are static per screen
  }, [key]);

  const replace = React.useCallback(
    (next: OppFilter, nextExtras: Record<string, string> = extras) => {
      const p = filterToParams(next);
      for (const [k, v] of Object.entries(nextExtras)) if (v) p.set(k, v);
      const s = p.toString();
      router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
    },
    [extras, pathname, router]
  );

  const setExtras = React.useCallback((next: Record<string, string>) => replace(filter, { ...extras, ...next }), [filter, extras, replace]);

  return { filter, setFilter: replace, extras, setExtras };
}
