import type { Metadata } from "next";

import { NewOpportunityView } from "@/components/opportunities/new-opportunity-view";

export const metadata: Metadata = { title: "New Opportunity" };

// A static segment, so /opportunities/new no longer falls into /opportunities/[id] (which
// tried to load an opportunity called "new"). Next 16: searchParams arrive as a Promise.
// ?account=<id>&account_name=<name> pre-selects the account (from Account 360);
// &follow_on=<id>&follow_on_code=<code> also locks it (follow-on of a closed opportunity; Back returns to it);
// &from=account|accounts sets where Back returns otherwise; ?draft=<id>&item=<key> fills it in from an assistant draft.
export default async function NewOpportunityPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const one = (k: string) => (typeof q[k] === "string" ? (q[k] as string) : undefined);
  return (
    <NewOpportunityView
      draft={{ draft: one("draft"), item: one("item") }}
      preset={{
        account_id: one("account"),
        account_name: one("account_name"),
        follow_on_of_id: one("follow_on"),
        follow_on_code: one("follow_on_code"),
        name: one("name"),
        from: one("from") === "account" ? "account" : one("from") === "accounts" ? "accounts" : undefined,
      }}
    />
  );
}
