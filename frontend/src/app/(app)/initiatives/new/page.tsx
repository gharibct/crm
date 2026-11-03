import type { Metadata } from "next";

import { NewInitiativeView } from "@/components/initiatives/new-initiative-view";

export const metadata: Metadata = { title: "New Sales Initiative" };

// A static segment, so /initiatives/new no longer falls into /initiatives/[id] (which
// tried to load an initiative called "new"). Next 16: searchParams arrive as a Promise.
// ?account=<id>&account_name=<name> pre-selects the account (from Account 360);
// &follow_on=<id> also locks it (follow-on of a closed initiative).
export default async function NewInitiativePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const one = (k: string) => (typeof q[k] === "string" ? (q[k] as string) : undefined);
  return (
    <NewInitiativeView
      preset={{ account_id: one("account"), account_name: one("account_name"), follow_on_of_id: one("follow_on"), name: one("name") }}
    />
  );
}
