import type { Metadata } from "next";

import { FunnelMatrixView } from "@/components/dashboard/funnel-matrix-view";

export const metadata: Metadata = { title: "Funnel & Performance Matrix" };

export default function FunnelMatrixPage() {
  return <FunnelMatrixView />;
}
