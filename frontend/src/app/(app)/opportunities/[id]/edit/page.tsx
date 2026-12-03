import type { Metadata } from "next";

import { EditOpportunityView } from "@/components/opportunities/edit-opportunity-view";

export const metadata: Metadata = { title: "Edit Opportunity" };

// Next 16: dynamic route params arrive as a Promise.
export default async function EditOpportunityPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <EditOpportunityView id={id} />;
}
