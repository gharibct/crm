"use client";

import * as React from "react";

// A paginated grid never scrolls vertically: pagination and a scrollbar do the same job. So the page
// size is the number of rows that fit the window with the grid's header AND its pagination bar both in
// view once the page is scrolled to the grid: window height minus the card title and padding above the
// header row, the header row (about 37px), the pagination bar (about 52px) and a margin of a row or so.
// Pass the grid's typical row height in px, and `extra` px for anything else between the header and the
// pagination bar's surroundings (a filter toolbar or footer note inside the card). Re-evaluated on resize.
export const GRID_CHROME = 260;

const subscribe = (onChange: () => void) => {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
};

export function useFitPageSize(
  rowHeight: number,
  { min = 5, max = 100, extra = 0 }: { min?: number; max?: number; extra?: number } = {},
): number {
  // 900 is only the server render's guess; the real height is read on the client.
  const height = React.useSyncExternalStore(subscribe, () => window.innerHeight, () => 900);
  return Math.min(max, Math.max(min, Math.floor((height - GRID_CHROME - extra) / rowHeight)));
}

/** For a grid with content above it (header, filters, tiles) where the whole page must fit the window without
 *  scrolling: measures where the grid starts on the page instead of assuming GRID_CHROME. `below` is everything
 *  under the first row's top that isn't rows (header row, pagination bar, card and page padding). Re-measured on
 *  resize and whenever the content above changes size (a banner, wrapped filter chips). */
export function useFitPageSizeBelow(
  ref: React.RefObject<HTMLElement | null>,
  rowHeight: number,
  { below, min = 5, max = 100 }: { below: number; min?: number; max?: number },
): number {
  const [space, setSpace] = React.useState<number | null>(null);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setSpace(window.innerHeight - (el.getBoundingClientRect().top + window.scrollY) - below);
    measure();
    window.addEventListener("resize", measure);
    // The container holds the content above the grid, so it resizes when that content does.
    const observer = new ResizeObserver(measure);
    if (el.parentElement) observer.observe(el.parentElement);
    return () => {
      window.removeEventListener("resize", measure);
      observer.disconnect();
    };
  }, [ref, below]);
  // Before the first measurement (server render), assume a 900px window with ~380px above the grid.
  const available = space ?? 900 - 380 - below;
  return Math.min(max, Math.max(min, Math.floor(available / rowHeight)));
}
