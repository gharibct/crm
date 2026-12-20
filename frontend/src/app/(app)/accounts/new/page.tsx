import type { Metadata } from "next";

import { NewAccountView } from "@/components/accounts/account-page-views";

export const metadata: Metadata = { title: "New Account" };

// A static segment, so /accounts/new doesn't fall into /accounts/[id].
// ?draft=<id>&item=<key> fills it in from an assistant draft. Next 16: searchParams arrive as a Promise.
export default async function NewAccountPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { draft, item } = await searchParams;
  return <NewAccountView draft={{ draft: typeof draft === "string" ? draft : undefined, item: typeof item === "string" ? item : undefined }} />;
}
