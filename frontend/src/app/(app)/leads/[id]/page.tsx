import type { Metadata } from "next";

import { LeadDetailView } from "@/components/leads/leads-view";

export const metadata: Metadata = {
  title: "Lead",
};

// Next 16: dynamic route params arrive as a Promise.
export default async function LeadPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <LeadDetailView id={id} />;
}
