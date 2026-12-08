import { api } from "@/lib/api/client";
import { saveBlob } from "@/lib/download";

export type ExportValue = string | number | boolean | null | undefined;
export type ExportColumn<T> = { header: string; value: (row: T) => ExportValue; money?: boolean };

/** Saves rows as a formatted .xlsx (the backend writes the file, so every export looks the same). */
export async function exportRows<T>(title: string, columns: ExportColumn<T>[], rows: T[]): Promise<void> {
  const blob = await api.postBlob("/exports/xlsx", {
    title,
    columns: columns.map((c) => ({ header: c.header, money: !!c.money })),
    rows: rows.map((r) => columns.map((c) => c.value(r) ?? null)),
  });
  const name = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  saveBlob(blob, `${name || "export"}.xlsx`);
}
