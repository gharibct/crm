import type { Metadata } from "next";

import { InterestDetailView } from "@/components/interests/interests-view";

export const metadata: Metadata = {
  title: "Sales Interest",
};

// Next 16: dynamic route params arrive as a Promise.
export default async function SalesInterestPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <InterestDetailView id={id} />;
}
