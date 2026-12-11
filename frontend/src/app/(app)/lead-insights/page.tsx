import type { Metadata } from "next";

import { LeadInsightsView } from "@/components/lead-insights/lead-insights-view";

export const metadata: Metadata = { title: "Lead Insights" };

export default function LeadInsightsPage() {
  return <LeadInsightsView />;
}
