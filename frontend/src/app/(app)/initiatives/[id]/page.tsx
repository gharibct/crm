import type { Metadata } from "next";

import { InitiativeDetailView } from "@/components/initiatives/initiative-detail-view";

export const metadata: Metadata = { title: "Sales Initiative" };

// Next 16: dynamic route params arrive as a Promise.
export default async function InitiativePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <InitiativeDetailView id={id} />;
}
