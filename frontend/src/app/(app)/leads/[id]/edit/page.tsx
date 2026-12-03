import type { Metadata } from "next";

import { LeadFormView } from "@/components/leads/lead-form-view";

export const metadata: Metadata = { title: "Edit Lead" };

export default async function EditLeadPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <LeadFormView id={id} />;
}
