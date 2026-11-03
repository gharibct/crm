import type { Metadata } from "next";

import { InitiativeDetailView } from "@/components/initiatives/initiative-detail-view";

export const metadata: Metadata = { title: "Sales Initiative" };

// Next 16: dynamic route params arrive as a Promise.
export default async function InitiativePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const { tab, action } = await searchParams;
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
  return <InitiativeDetailView id={id} initialTab={one(tab)} initialAction={one(action)} />;
}
