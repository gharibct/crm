import { api, type Page } from "@/lib/api/client";

const BATCH = 200; // the largest page the API serves
export const MAX_EXPORT_ROWS = 20_000; // backend schemas/export.py

/** Every row of a paged list under `params` (grid export: the file holds all matches, not the page on screen). */
export async function fetchAll<T>(path: string, params: URLSearchParams): Promise<T[]> {
  const p = new URLSearchParams(params);
  p.set("limit", String(BATCH));
  const rows: T[] = [];
  for (;;) {
    p.set("skip", String(rows.length));
    const page = await api.get<Page<T>>(`${path}?${p.toString()}`);
    if (page.total > MAX_EXPORT_ROWS) {
      throw new Error(`${page.total} rows match; narrow the filters to ${MAX_EXPORT_ROWS} or fewer.`);
    }
    rows.push(...page.items);
    if (!page.items.length || rows.length >= page.total) return rows;
  }
}
