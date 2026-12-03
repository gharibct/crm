import type { Metadata } from "next";

import { EditContactView } from "@/components/accounts/contact-page-views";

export const metadata: Metadata = { title: "Edit Contact" };

// Next 16: dynamic route params arrive as a Promise.
export default async function EditContactPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <EditContactView id={id} />;
}
