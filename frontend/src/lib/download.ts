import { api } from "@/lib/api/client";

export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** Fetches an authenticated file (Excel export) and saves it under `filename`. */
export async function downloadFile(path: string, filename: string): Promise<void> {
  saveBlob(await api.getBlob(path), filename);
}
