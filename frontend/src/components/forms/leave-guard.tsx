"use client";

import * as React from "react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

// Leave-without-saving guard for edit / new forms (redesign). While `dirty`, clicking an in-app link,
// pressing the browser's back button, or reloading / closing the tab asks first. In-app links and Back
// open the dialog (Discard / Keep editing / Save); reload and close get the browser's own prompt.
// `onSave` is optional: without it the dialog offers Discard and Keep editing only. Esc and a click
// outside mean Keep editing.

export function useLeaveGuard(dirty: boolean, onSave?: () => void) {
  const router = useRouter();
  const [pending, setPending] = React.useState<{ href: string } | { back: true } | null>(null);
  const bypass = React.useRef(false);

  React.useEffect(() => {
    if (!dirty) return;
    const beforeUnload = (e: BeforeUnloadEvent) => {
      if (!bypass.current) e.preventDefault();
    };
    const onClick = (e: MouseEvent) => {
      if (bypass.current || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.origin !== window.location.origin) return;
      if (a.pathname === window.location.pathname && a.search === window.location.search) return;
      e.preventDefault();
      e.stopPropagation();
      setPending({ href: a.pathname + a.search + a.hash });
    };
    // Browser back: park a copy of the current entry (keeps Next's own history state intact) so popstate fires
    // while we are still on this page.
    window.history.pushState(window.history.state, "", window.location.href);
    const onPop = () => {
      if (bypass.current) return;
      window.history.pushState(window.history.state, "", window.location.href);
      setPending({ back: true });
    };
    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", onClick, true);
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("popstate", onPop);
    };
  }, [dirty]);

  const discard = () => {
    const target = pending;
    bypass.current = true;
    setPending(null);
    if (target && "href" in target) router.push(target.href);
    // The sentinel entry we pushed sits on top: step back past it and the page we came from.
    else window.history.go(-2);
  };

  const dialog = (
    <Dialog open={!!pending} onOpenChange={(open) => !open && setPending(null)}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{onSave ? "Save changes?" : "Discard your changes?"}</DialogTitle>
          <DialogDescription>
            {onSave ? "You have unsaved changes on this page." : "Anything you entered on this page will be lost."}
          </DialogDescription>
        </DialogHeader>
        {/* UX DESIGN.md: one right-aligned row, primary last; the red Discard comes first in it. */}
        <DialogFooter>
          <Button type="button" variant="ghost" className="text-danger hover:text-danger" onClick={discard}>
            Discard
          </Button>
          <Button type="button" variant="outline" onClick={() => setPending(null)}>
            Keep editing
          </Button>
          {onSave ? (
            <Button
              type="button"
              onClick={() => {
                setPending(null);
                onSave();
              }}
            >
              Save
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  return { dialog };
}
