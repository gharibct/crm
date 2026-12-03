"use client";

import * as React from "react";

import { PaginationBar } from "@/components/forms/pagination-bar";
import { TD } from "@/components/shared/glass-kit";
import { useFitPageSize } from "@/hooks/use-fit-page-size";
import { cn } from "@/lib/utils";

export type GridColumn<T> = {
  key: string;
  header: React.ReactNode;
  cell: (row: T) => React.ReactNode;
  /** Tailwind width for the <col>, e.g. "w-36"; omit for the flexible column. */
  width?: string;
  align?: "right";
  className?: string;
};

/** Row height in px: h-14 cells plus the 1px row border. */
const ROW_HEIGHT = 57;

/** Read-only grid over an in-memory list (setup screens: the config bundle and the sales structure are loaded
 *  whole), paginated so it never scrolls vertically. The page size fits the window (useFitPageSize) and drops
 *  one more row so a wrapped subtitle or toolbar never forces a scroll. Pass `extra` for the px of anything
 *  else inside the card (a filter toolbar, a footer note), and change `resetKey` when the filters change so
 *  the grid goes back to page 1. Edits happen in drawers, never in the cells. */
export function PagedGrid<T>({
  columns,
  rows,
  rowKey,
  empty,
  extra = 0,
  resetKey = "",
  minWidth = "min-w-[640px]",
  rowClassName,
}: {
  columns: GridColumn<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  empty: string;
  extra?: number;
  resetKey?: string;
  minWidth?: string;
  rowClassName?: (row: T) => string | undefined;
}) {
  const page = Math.max(5, useFitPageSize(ROW_HEIGHT, { extra }) - 1);
  const [state, setState] = React.useState({ key: resetKey, skip: 0 });
  const skip = state.key === resetKey ? state.skip : 0;
  // Deleting the last row of the last page must not leave an empty page behind.
  const start = skip < rows.length ? skip : Math.max(0, Math.floor((rows.length - 1) / page) * page);
  const pageRows = rows.slice(start, start + page);

  return (
    <>
      <div className="overflow-x-auto">
        <table className={cn("w-full table-fixed border-collapse text-sm", minWidth)}>
          <colgroup>
            {columns.map((c) => (
              <col key={c.key} className={c.width} />
            ))}
          </colgroup>
          <thead className="bg-table-header-bg">
            <tr className="text-left text-xs font-medium text-table-header-fg">
              {columns.map((c) => (
                <th key={c.key} className={cn("px-2.5 py-2.5 first:pl-6 last:pr-6", c.align === "right" && "text-right")}>
                  {c.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="px-6 py-8 text-center text-ink-muted">
                  {empty}
                </td>
              </tr>
            ) : null}
            {pageRows.map((row) => (
              <tr key={rowKey(row)} className={cn("last:[&>td]:border-b-0 hover:[&>td]:bg-brand-wash/50", rowClassName?.(row))}>
                {columns.map((c) => (
                  <td key={c.key} className={cn(TD, "h-14", c.align === "right" && "text-right whitespace-nowrap", c.className)}>
                    {c.cell(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > 0 ? (
        <PaginationBar skip={start} limit={page} total={rows.length} onPageChange={(s) => setState({ key: resetKey, skip: s })} />
      ) : null}
    </>
  );
}
