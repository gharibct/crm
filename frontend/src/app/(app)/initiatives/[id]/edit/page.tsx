import type { Metadata } from "next";

import { EditInitiativeView } from "@/components/initiatives/edit-initiative-view";

export const metadata: Metadata = { title: "Edit Sales Initiative" };

// Next 16: dynamic route params arrive as a Promise.
export default async function EditInitiativePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <EditInitiativeView id={id} />;
}
