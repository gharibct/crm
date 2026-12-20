import type { Metadata } from "next";

import { NewContactView } from "@/components/accounts/contact-page-views";

export const metadata: Metadata = { title: "New Contact" };

// A static segment, so /contacts/new doesn't fall into /contacts/[id]. Next 16: searchParams arrive as a Promise.
// ?account=<id>&account_name=<name> fixes the account (from an account record); &from=account sends Back there.
export default async function NewContactPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const one = (k: string) => (typeof q[k] === "string" ? (q[k] as string) : undefined);
  return (
    <NewContactView
      draft={{ draft: one("draft"), item: one("item") }}
      preset={{
        account_id: one("account"),
        account_name: one("account_name"),
        from: one("from") === "account" ? "account" : one("from") === "contacts" ? "contacts" : undefined,
      }}
    />
  );
}
