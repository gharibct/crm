import type { Metadata } from "next";

import { LeadDetailView } from "@/components/leads/lead-detail-view";

export const metadata: Metadata = { title: "Lead" };

// Next 16: dynamic route params arrive as a Promise.
export default async function LeadPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const { tab } = await searchParams;
  return <LeadDetailView id={id} initialTab={typeof tab === "string" ? tab : undefined} />;
}
