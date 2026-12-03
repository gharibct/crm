"use client";

import { useSyncExternalStore } from "react";

// Subscribes to a CSS media query. The server snapshot is `false` so the first paint matches SSR.
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (notify) => {
      const mq = window.matchMedia(query);
      mq.addEventListener("change", notify);
      return () => mq.removeEventListener("change", notify);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}
