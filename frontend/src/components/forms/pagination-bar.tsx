import * as React from "react";

import { cn } from "@/lib/utils";

// Skip/limit pagination controls for server-paginated grids; styled to match RegisterTable/
// StatusBadge's slate/blue conventions.
export function PaginationBar({
  skip,
  limit,
  total,
  onPageChange,
}: {
  skip: number;
  limit: number;
  total: number;
  onPageChange: (skip: number) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const currentPage = Math.floor(skip / limit) + 1;
  const rangeStart = total === 0 ? 0 : skip + 1;
  const rangeEnd = Math.min(skip + limit, total);

  const pageNumbers = Array.from({ length: totalPages }, (_, i) => i + 1).filter(
    (page) => page === 1 || page === totalPages || Math.abs(page - currentPage) <= 1
  );

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-surface px-4 py-3 text-sm">
      <p className="text-ink-muted">
        Showing <span className="font-semibold text-ink">{rangeStart}</span> to{" "}
        <span className="font-semibold text-ink">{rangeEnd}</span> of{" "}
        <span className="font-semibold text-ink">{total}</span> entries
      </p>

      <div className="flex items-center gap-1">
        <button
          type="button"
          disabled={currentPage <= 1}
          onClick={() => onPageChange(Math.max(0, skip - limit))}
          className="rounded-md border border-line px-3 py-1.5 font-semibold text-ink-body hover:bg-surface-subtle disabled:cursor-not-allowed disabled:opacity-40"
        >
          Previous
        </button>

        {pageNumbers.map((page, i) => {
          const prev = pageNumbers[i - 1];
          const showEllipsis = prev !== undefined && page - prev > 1;
          return (
            <React.Fragment key={page}>
              {showEllipsis ? <span className="px-1.5 text-field-placeholder">…</span> : null}
              <button
                type="button"
                onClick={() => onPageChange((page - 1) * limit)}
                className={cn(
                  "rounded-md border px-3 py-1.5 font-semibold",
                  page === currentPage
                    ? "border-link bg-link text-white"
                    : "border-line text-ink-body hover:bg-surface-subtle"
                )}
              >
                {page}
              </button>
            </React.Fragment>
          );
        })}

        <button
          type="button"
          disabled={currentPage >= totalPages}
          onClick={() => onPageChange(skip + limit)}
          className="rounded-md border border-line px-3 py-1.5 font-semibold text-ink-body hover:bg-surface-subtle disabled:cursor-not-allowed disabled:opacity-40"
        >
          Next
        </button>
      </div>
    </div>
  );
}
