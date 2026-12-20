import type { Metadata } from "next";

import { EditOpportunityView } from "@/components/opportunities/edit-opportunity-view";

export const metadata: Metadata = { title: "Edit Opportunity" };

// Next 16: dynamic route params arrive as a Promise.
export default async function EditOpportunityPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const { review, suggestion, field, value } = await searchParams;
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
  // From a weekly review suggestion: the form starts with the proposal.
  return <EditOpportunityView id={id} source={{ review: one(review), suggestion: one(suggestion), field: one(field), value: one(value) }} />;
}
