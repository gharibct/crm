import type { Metadata } from "next";

import { OpportunityDetailView } from "@/components/opportunities/opportunity-detail-view";

export const metadata: Metadata = { title: "Opportunity" };

// Next 16: dynamic route params arrive as a Promise.
export default async function OpportunityPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const { tab, action, stage, review, suggestion } = await searchParams;
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
  return <OpportunityDetailView id={id} initialTab={one(tab)} initialAction={one(action)} initialStage={one(stage)} source={{ review: one(review), suggestion: one(suggestion) }} />;
}
