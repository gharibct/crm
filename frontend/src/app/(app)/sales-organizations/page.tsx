import type { Metadata } from "next";

import { SalesOrganizationsView } from "@/components/access/sales-organizations-view";

export const metadata: Metadata = {
  title: "Sales Organization",
};

export default function SalesOrganizationsPage() {
  return <SalesOrganizationsView />;
}
