import type { Metadata } from "next";

import { LeadFormView } from "@/components/leads/lead-form-view";

export const metadata: Metadata = { title: "New Lead" };

// A static segment, so /leads/new doesn't fall into /leads/[id]. ?account=<id>&account_name=<name> pre-selects the
// account (from Account 360); ?draft=<id>&item=<key> fills it in from an assistant draft. Next 16: searchParams arrive as a Promise.
export default async function NewLeadPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const one = (k: string) => (typeof q[k] === "string" ? (q[k] as string) : undefined);
  return <LeadFormView accountId={one("account")} accountName={one("account_name")} draft={{ draft: one("draft"), item: one("item") }} />;
}
