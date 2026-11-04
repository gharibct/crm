"use client";

import * as React from "react";

import { cn } from "@/lib/utils";

/** Horizontal scroller with a second scrollbar above the content, kept in sync with the one below, so a
 *  tall board can be scrolled sideways without first scrolling to its bottom. The top bar only appears
 *  while the content overflows. */
export function TopScrollX({ children, className }: { children: React.ReactNode; className?: string }) {
  const topRef = React.useRef<HTMLDivElement>(null);
  const mainRef = React.useRef<HTMLDivElement>(null);
  const syncing = React.useRef(false);
  const [width, setWidth] = React.useState(0);
  const [visible, setVisible] = React.useState(false);

  React.useEffect(() => {
    const main = mainRef.current;
    if (!main) return;
    const measure = () => {
      setWidth(main.scrollWidth);
      setVisible(main.scrollWidth > main.clientWidth + 1);
    };
    const ro = new ResizeObserver(measure);
    ro.observe(main);
    if (main.firstElementChild) ro.observe(main.firstElementChild);
    return () => ro.disconnect();
  }, []);

  // One side moves the other; the flag stops the echo from bouncing back.
  const follow = (from: HTMLDivElement | null, to: HTMLDivElement | null) => {
    if (!from || !to) return;
    if (syncing.current) {
      syncing.current = false;
      return;
    }
    if (to.scrollLeft !== from.scrollLeft) {
      syncing.current = true;
      to.scrollLeft = from.scrollLeft;
    }
  };

  return (
    <div className={className}>
      <div
        ref={topRef}
        aria-hidden
        onScroll={() => follow(topRef.current, mainRef.current)}
        className={cn("overflow-x-auto overflow-y-hidden", !visible && "hidden")}
      >
        <div style={{ width, height: 1 }} />
      </div>
      <div ref={mainRef} onScroll={() => follow(mainRef.current, topRef.current)} className="overflow-x-auto pb-2">
        {children}
      </div>
    </div>
  );
}
