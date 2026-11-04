import * as React from "react";

// Titled two-column block inside a drawer form (title, optional note, then a 2-column
// grid of fields). Shared by every register drawer.
export function Section({ title, note, children }: { title: React.ReactNode; note?: string; children: React.ReactNode }) {
  return (
    <section>
      <div className="mb-3">
        <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">{title}</h3>
        {note ? <p className="text-xs text-slate-500">{note}</p> : null}
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-4">{children}</div>
    </section>
  );
}
