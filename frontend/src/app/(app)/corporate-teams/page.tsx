import type { Metadata } from "next";

import { CorporateTeamsView } from "@/components/access/corporate-teams-view";

export const metadata: Metadata = {
  title: "Corporate Teams",
};

export default function CorporateTeamsPage() {
  return <CorporateTeamsView />;
}
