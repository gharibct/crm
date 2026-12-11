"use client";

import * as React from "react";
import { ArrowDown, ArrowUp } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { Facet } from "@/lib/api/analysis";

/** "Choose filters": tick the groups the panel shows and move them up or down. Saved per user on Apply. Mount it
 *  only while open, so it starts from the current choice each time. */
export function ChooseFiltersDialog({
  facets,
  groups,
  onApply,
  onDefault,
  onClose,
}: {
  facets: Facet[];
  groups: string[];
  onApply: (groups: string[]) => void;
  onDefault: () => void;
  onClose: () => void;
}) {
  const label = (key: string) => facets.find((f) => f.key === key)?.label ?? key;
  // Chosen groups first in their order, then the rest unticked.
  const [order, setOrder] = React.useState<string[]>(() => [
    ...groups,
    ...facets.map((f) => f.key).filter((k) => !groups.includes(k)),
  ]);
  const [ticked, setTicked] = React.useState<Set<string>>(() => new Set(groups));

  const move = (i: number, by: number) =>
    setOrder((o) => {
      const next = [...o];
      [next[i], next[i + by]] = [next[i + by], next[i]];
      return next;
    });

  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Choose filters</DialogTitle>
          <DialogDescription>Pick the filters the panel shows and their order. Remembered for you on this browser.</DialogDescription>
        </DialogHeader>
        <ul className="max-h-[55vh] divide-y divide-line-soft overflow-y-auto">
          {order.map((key, i) => (
            <li key={key} className="flex items-center gap-2 py-2">
              <label className="flex flex-1 cursor-pointer items-center gap-2 text-sm text-ink-body">
                <Checkbox
                  checked={ticked.has(key)}
                  onCheckedChange={(c) =>
                    setTicked((t) => {
                      const next = new Set(t);
                      if (c) next.add(key);
                      else next.delete(key);
                      return next;
                    })
                  }
                />
                {label(key)}
              </label>
              <Button variant="ghost" size="icon" aria-label={`Move ${label(key)} up`} disabled={i === 0} onClick={() => move(i, -1)}>
                <ArrowUp className="size-4" />
              </Button>
              <Button variant="ghost" size="icon" aria-label={`Move ${label(key)} down`} disabled={i === order.length - 1} onClick={() => move(i, 1)}>
                <ArrowDown className="size-4" />
              </Button>
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button variant="ghost" onClick={onDefault}>
            Default
          </Button>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => onApply(order.filter((k) => ticked.has(k)))}>Apply</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
