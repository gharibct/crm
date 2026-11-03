import type { Metadata } from "next";

import { PerformanceDashboardView } from "@/components/dashboard/performance-dashboard-view";

export const metadata: Metadata = { title: "Sales Performance" };

export default function PerformanceDashboardPage() {
  return <PerformanceDashboardView />;
}
