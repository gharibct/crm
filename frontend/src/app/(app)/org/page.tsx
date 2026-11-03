import type { Metadata } from "next";

import { SalesOrgView } from "@/components/org/sales-org-view";

export const metadata: Metadata = {
  title: "Sales Organization",
};

export default function OrgPage() {
  return <SalesOrgView />;
}
