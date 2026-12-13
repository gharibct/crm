"use client";

import * as React from "react";
import { notifyManager, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";

/** Quick responses (cache, small lists) never show the loader, so it does not flicker. */
const SHOW_AFTER_MS = 250;

/** True while a screen still shows the previous filter's / page's data (keepPreviousData) and the new data is on its
 *  way. Not useIsFetching(): that also counts background refreshes, where the figures on screen already match the
 *  selection. First loads have their own LoadingState. Typeahead queries opt out with `meta: { silent: true }`. */
function isReplacingData(client: QueryClient) {
  return client
    .getQueryCache()
    .getAll()
    .some(
      (q) =>
        q.state.fetchStatus === "fetching" &&
        !q.meta?.silent &&
        q.observers.some((o) => o.getCurrentResult().isPlaceholderData),
    );
}

function useReplacingData() {
  const client = useQueryClient();
  return React.useSyncExternalStore(
    // batchCalls defers the update: the cache can emit while another component is rendering.
    React.useCallback((onChange) => client.getQueryCache().subscribe(notifyManager.batchCalls(onChange)), [client]),
    () => isReplacingData(client),
    () => false,
  );
}

/** The one loader for filter, period, tab and page changes on every screen: a small card in the centre of the window.
 *  It does not dim or block the page, so the user can still change the selection while it loads. */
export function GlobalLoadingIndicator() {
  return useReplacingData() ? <LoadingCard /> : null;
}

function LoadingCard() {
  const [visible, setVisible] = React.useState(false);
  React.useEffect(() => {
    const timer = setTimeout(() => setVisible(true), SHOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  if (!visible) return null;
  return (
    <div className="pointer-events-none fixed inset-0 z-[90] flex items-center justify-center">
      <div role="status" className="flex items-center gap-3 rounded-card border border-line bg-surface px-6 py-4 shadow-pop">
        <Loader2 className="size-5 animate-spin text-link" />
        <span className="text-sm font-semibold text-ink-body">Loading…</span>
      </div>
    </div>
  );
}
