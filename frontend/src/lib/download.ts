import { api } from "@/lib/api/client";

/** Fetches an authenticated file (Excel export) and saves it under `filename`. */
export async function downloadFile(path: string, filename: string): Promise<void> {
  const blob = await api.getBlob(path);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
