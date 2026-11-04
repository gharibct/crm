"use client";

import * as React from "react";

// A paginated grid never scrolls vertically: pagination and a scrollbar do the same job. So the page
// size is the number of rows that fit the window with the grid's header AND its pagination bar both in
// view once the page is scrolled to the grid: window height minus the card title and padding above the
// header row, the header row (about 37px), the pagination bar (about 52px) and a margin of a row or so.
// Pass the grid's typical row height in px. Re-evaluated when the window resizes.
export const GRID_CHROME = 260;

const subscribe = (onChange: () => void) => {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
};

export function useFitPageSize(rowHeight: number, { min = 5, max = 100 }: { min?: number; max?: number } = {}): number {
  // 900 is only the server render's guess; the real height is read on the client.
  const height = React.useSyncExternalStore(subscribe, () => window.innerHeight, () => 900);
  return Math.min(max, Math.max(min, Math.floor((height - GRID_CHROME) / rowHeight)));
}
