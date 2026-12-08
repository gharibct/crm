"use client";

import * as React from "react";
import { Search } from "lucide-react";

import { ExportButton } from "@/components/forms/export-button";
import { SortTh, TD } from "@/components/shared/glass-kit";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { Bucket } from "@/lib/api/analytics";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

import { pct } from "./ui";

/** Every sales owner of the "By sales owner" card in one grid (opened from its "N other owners" row). Selecting an
 *  owner closes the popup and opens that owner's deals in the drill-down panel, as a bar on the card does. */
export function OwnerListDialog({
  open,
  onOpenChange,
  owners,
  selected,
  onOwner,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  owners: Bucket[];
  selected: string | null;
  onOwner: (b: Bucket) => void;
}) {
  const [q, setQ] = React.useState("");
  const total = owners.reduce((s, b) => s + b.value, 0);
  const needle = q.trim().toLowerCase();
  // Rank is the owner's place among all owners (largest open value first), kept while searching.
  const rows = owners.map((b, i) => ({ b, rank: i + 1 })).filter(({ b }) => !needle || b.label.toLowerCase().includes(needle));
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) setQ("");
        onOpenChange(o);
      }}
    >
      <DialogContent className="max-w-3xl gap-3 p-0 pt-6">
        <DialogHeader className="px-6">
          <DialogTitle>All sales owners</DialogTitle>
          <DialogDescription>
            Open pipeline by sales owner, largest first · {owners.length} owners · {formatMoney(total)}. Select an owner to
            see their deals.
          </DialogDescription>
        </DialogHeader>
        <ExportButton
          size="sm"
          className="mx-6 self-end"
          title="Open pipeline by sales owner"
          columns={[
            { header: "#", value: (r: (typeof rows)[number]) => r.rank },
            { header: "Sales owner", value: (r) => r.b.label },
            { header: "Deals", value: (r) => r.b.count },
            { header: "Open value (USD)", value: (r) => r.b.value, money: true },
            { header: "Weighted (USD)", value: (r) => r.b.weighted, money: true },
            { header: "Share %", value: (r) => (total ? Math.round((r.b.value / total) * 100) : 0) },
          ]}
          rows={() => rows}
          disabled={!rows.length}
        />
        <div className="relative mx-6">
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-field-placeholder" />
          <Input aria-label="Search sales owners" placeholder="Search owners…" className="h-9 pl-9" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="min-h-0 overflow-y-auto pb-2">
          <table className="w-full table-fixed border-collapse text-sm">
            <colgroup>
              <col className="w-[9%]" />
              <col className="w-[37%]" />
              <col className="w-[12%]" />
              <col className="w-[16%]" />
              <col className="w-[16%]" />
              <col className="w-[10%]" />
            </colgroup>
            <thead className="sticky top-0 z-10 border-b border-line bg-surface">
              <tr>
                <SortTh label="#" />
                <SortTh label="Sales owner" />
                <SortTh label="Deals" right />
                <SortTh label="Open value" right />
                <SortTh label="Weighted" right />
                <SortTh label="Share" right />
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-6 py-8 text-center text-ink-muted">
                    No sales owner matches &ldquo;{q.trim()}&rdquo;.
                  </td>
                </tr>
              ) : null}
              {rows.map(({ b, rank }) => {
                const on = `owner:${b.key}` === selected;
                return (
                  <tr
                    key={b.key}
                    tabIndex={0}
                    aria-selected={on}
                    onClick={() => onOwner(b)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onOwner(b);
                      }
                    }}
                    className={cn("cursor-pointer outline-none hover:bg-brand-wash focus-visible:bg-brand-wash", on && "bg-brand-wash")}
                  >
                    <td className={cn(TD, "text-ink-muted tabular-nums")}>{rank}</td>
                    <td className={cn(TD, "truncate font-medium text-ink")} title={b.label}>
                      {b.label}
                    </td>
                    <td className={cn(TD, "text-right tabular-nums")}>{b.count}</td>
                    <td className={cn(TD, "text-right font-semibold text-ink tabular-nums")}>{formatMoney(b.value)}</td>
                    <td className={cn(TD, "text-right tabular-nums")}>{formatMoney(b.weighted)}</td>
                    <td className={cn(TD, "text-right tabular-nums")}>{pct(b.value, total)}%</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </DialogContent>
    </Dialog>
  );
}
