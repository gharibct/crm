import type { Metadata } from "next";

import { AnalysisView } from "@/components/analysis/analysis-view";

export const metadata: Metadata = { title: "Sales Insights" };

export default function AnalysisPage() {
  return <AnalysisView />;
}
