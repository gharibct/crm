import type { Metadata } from "next";

import { InitiativesView } from "@/components/initiatives/initiatives-view";

export const metadata: Metadata = { title: "Sales Initiatives" };

export default function InitiativesPage() {
  return <InitiativesView />;
}
