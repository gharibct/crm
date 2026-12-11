import type { Metadata } from "next";

import { PipelineDashboardView } from "@/components/dashboard/pipeline-dashboard-view";

export const metadata: Metadata = { title: "Revenue Analysis · Revenue Pipeline" };

export default function RevenuePipelinePage() {
  return <PipelineDashboardView measure="revenue" />;
}
