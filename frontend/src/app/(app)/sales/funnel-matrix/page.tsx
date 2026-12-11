import type { Metadata } from "next";

import { FunnelMatrixView } from "@/components/dashboard/funnel-matrix-view";

export const metadata: Metadata = { title: "Sales Analysis · Funnel Matrix" };

export default function SalesFunnelMatrixPage() {
  return <FunnelMatrixView measure="sales" />;
}
