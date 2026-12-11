import type { Metadata } from "next";

import { PipelineDashboardView } from "@/components/dashboard/pipeline-dashboard-view";

export const metadata: Metadata = { title: "Sales Analysis · Sales Pipeline" };

export default function SalesPipelinePage() {
  return <PipelineDashboardView measure="sales" />;
}
