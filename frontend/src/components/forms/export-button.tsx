"use client";

import * as React from "react";
import { Download } from "lucide-react";

import { ButtonSpinner } from "@/components/forms/form-primitives";
import { Button } from "@/components/ui/button";
import { exportRows, type ExportColumn } from "@/lib/export";
import { usePageBanner } from "@/stores/page-banner";

/** "Export to Excel" for a grid. `rows` is called on click: pass the whole filtered list, not the visible page. */
export function ExportButton<T>({
  title,
  columns,
  rows,
  disabled,
  size,
  className,
}: {
  /** Sheet heading and file name. */
  title: string;
  columns: ExportColumn<T>[];
  rows: () => T[] | Promise<T[]>;
  disabled?: boolean;
  size?: React.ComponentProps<typeof Button>["size"];
  className?: string;
}) {
  const banner = usePageBanner();
  const [busy, setBusy] = React.useState(false);
  const run = async () => {
    setBusy(true);
    try {
      await exportRows(title, columns, await rows());
      banner.showSuccess("Export downloaded.");
    } catch (err) {
      banner.showError(err instanceof Error ? err.message : "Could not export.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button type="button" variant="outline" size={size} className={className} disabled={disabled || busy} onClick={run}>
      {busy ? <ButtonSpinner /> : <Download className="size-4" />} Export to Excel
    </Button>
  );
}

/** Height of GridExportBar, for screens that fit their page size to the window. */
export const GRID_EXPORT_BAR_PX = 52;

/** The export button as a grid's own header row, for cards that have no title or tab row to hold it. */
export function GridExportBar<T>(props: React.ComponentProps<typeof ExportButton<T>>) {
  return (
    <div className="flex justify-end px-5 py-2.5 sm:px-6">
      <ExportButton size="sm" {...props} />
    </div>
  );
}
