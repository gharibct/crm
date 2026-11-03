import type { Metadata } from "next";

import { AccountDetailView } from "@/components/accounts/account-detail-view";

export const metadata: Metadata = {
  title: "Account",
};

// Next 16: dynamic route params arrive as a Promise.
export default async function AccountPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <AccountDetailView id={id} />;
}
