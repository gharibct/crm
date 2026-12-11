import type { Metadata } from "next";

import { FunnelMatrixView } from "@/components/dashboard/funnel-matrix-view";

export const metadata: Metadata = { title: "Revenue Analysis · Funnel Matrix" };

export default function RevenueFunnelMatrixPage() {
  return <FunnelMatrixView measure="revenue" />;
}
