import type { Metadata } from "next";

import { ReportViewerView } from "@/components/reports/report-viewer-view";

export const metadata: Metadata = { title: "Report" };

// Next 16: dynamic route params arrive as a Promise.
export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ReportViewerView id={id} />;
}
