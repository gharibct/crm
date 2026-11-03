"use client";

import * as React from "react";
import { ArrowDown, ArrowUp, Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { ApiError } from "@/lib/api/client";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";

export type ListRow = { id: string; label: string; is_active: boolean };

/** Editable list of labelled values: inline rename (on blur), activate /
 *  deactivate (never delete), optional reordering, and an add box. */
export function EditableList({
  rows,
  onRename,
  onToggle,
  onAdd,
  onMove,
  addPlaceholder = "Add a value…",
}: {
  rows: ListRow[];
  onRename: (row: ListRow, label: string) => Promise<unknown>;
  onToggle: (row: ListRow, active: boolean) => Promise<unknown>;
  onAdd: (label: string) => Promise<unknown>;
  onMove?: (ids: string[]) => Promise<unknown>;
  addPlaceholder?: string;
}) {
  const banner = usePageBanner();
  const [text, setText] = React.useState("");
  const run = (p: Promise<unknown>, ok: string) =>
    p.then(
      () => banner.showSuccess(ok),
      (err) => banner.showError(err instanceof ApiError ? err.message : "Could not save the change.")
    );
  const move = (i: number, dir: -1 | 1) => {
    const ids = rows.map((r) => r.id);
    const j = i + dir;
    if (!onMove || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    run(onMove(ids), "Order saved.");
  };

  return (
    <div className="space-y-2">
      {rows.map((r, i) => (
        <div key={r.id} className="flex items-center gap-2">
          {onMove ? (
            <div className="flex flex-col">
              <button type="button" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)} className="text-slate-400 hover:text-slate-700 disabled:opacity-30">
                <ArrowUp className="size-3.5" />
              </button>
              <button type="button" aria-label="Move down" disabled={i === rows.length - 1} onClick={() => move(i, 1)} className="text-slate-400 hover:text-slate-700 disabled:opacity-30">
                <ArrowDown className="size-3.5" />
              </button>
            </div>
          ) : null}
          <Input
            aria-label="Label"
            defaultValue={r.label}
            className={cn("h-9 flex-1", !r.is_active && "text-slate-400")}
            onBlur={(e) => {
              const next = e.target.value.trim();
              if (next && next !== r.label) run(onRename(r, next), "Label updated; existing records show the new label.");
              else e.target.value = r.label;
            }}
          />
          <label className="flex w-24 items-center gap-1.5 text-xs text-slate-600">
            <Checkbox checked={r.is_active} onCheckedChange={(v) => run(onToggle(r, v === true), v === true ? "Activated." : "Deactivated.")} />
            Active
          </label>
        </div>
      ))}
      <form
        className="flex gap-2 pt-2"
        onSubmit={(e) => {
          e.preventDefault();
          const label = text.trim();
          if (!label) return;
          run(onAdd(label), `Added “${label}”.`).then(() => setText(""));
        }}
      >
        <Input aria-label="New value" className="h-9 flex-1" value={text} onChange={(e) => setText(e.target.value)} placeholder={addPlaceholder} />
        <Button type="submit" size="sm" className="h-9" disabled={!text.trim()}>
          <Plus className="size-3.5" /> Add
        </Button>
      </form>
    </div>
  );
}
