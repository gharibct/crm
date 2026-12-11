import type { Metadata } from "next";

import { PerformanceDashboardView } from "@/components/dashboard/performance-dashboard-view";

export const metadata: Metadata = { title: "Sales Analysis · Sales Performance" };

export default function SalesPerformancePage() {
  return <PerformanceDashboardView measure="sales" />;
}
