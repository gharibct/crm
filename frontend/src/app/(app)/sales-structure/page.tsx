import type { Metadata } from "next";

import { SalesStructureView } from "@/components/sales-structure/sales-structure-view";

export const metadata: Metadata = { title: "Sales Structure" };

export default function SalesStructurePage() {
  return <SalesStructureView />;
}
