import type { Metadata } from "next";

import { OpportunityDetailView } from "@/components/opportunities/opportunity-detail-view";

export const metadata: Metadata = {
  title: "Opportunity",
};

// Next 16: dynamic route params arrive as a Promise.
export default async function OpportunityPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <OpportunityDetailView id={id} />;
}
