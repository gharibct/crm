import type { Metadata } from "next";

import { PipelineDashboardView } from "@/components/dashboard/pipeline-dashboard-view";

export const metadata: Metadata = { title: "Sales Pipeline & Forecast" };

export default function PipelineDashboardPage() {
  return <PipelineDashboardView />;
}
