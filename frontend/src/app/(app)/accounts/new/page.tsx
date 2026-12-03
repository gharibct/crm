import type { Metadata } from "next";

import { NewAccountView } from "@/components/accounts/account-page-views";

export const metadata: Metadata = { title: "New Account" };

// A static segment, so /accounts/new doesn't fall into /accounts/[id].
export default function NewAccountPage() {
  return <NewAccountView />;
}
