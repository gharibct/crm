import type { Metadata } from "next";

import { PerformanceDashboardView } from "@/components/dashboard/performance-dashboard-view";

export const metadata: Metadata = { title: "Revenue Analysis · Revenue Performance" };

export default function RevenuePerformancePage() {
  return <PerformanceDashboardView measure="revenue" />;
}
