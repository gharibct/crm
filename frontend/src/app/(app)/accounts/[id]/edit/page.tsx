import type { Metadata } from "next";

import { EditAccountView } from "@/components/accounts/account-page-views";

export const metadata: Metadata = { title: "Edit Account" };

// Next 16: dynamic route params arrive as a Promise.
export default async function EditAccountPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <EditAccountView id={id} />;
}
