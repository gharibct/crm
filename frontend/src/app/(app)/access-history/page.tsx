import type { Metadata } from "next";

import { AccessHistoryView } from "@/components/access/access-history-view";

export const metadata: Metadata = {
  title: "User Access History",
};

export default function AccessHistoryPage() {
  return <AccessHistoryView />;
}
