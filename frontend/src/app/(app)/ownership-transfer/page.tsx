import type { Metadata } from "next";

import { BulkTransferView } from "@/components/ownership/bulk-transfer-view";

export const metadata: Metadata = {
  title: "Bulk Ownership Transfer",
};

export default function OwnershipTransferPage() {
  return <BulkTransferView />;
}
