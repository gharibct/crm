import type { Metadata } from "next";

import { VisibilityProfilesView } from "@/components/access/visibility-profiles-view";

export const metadata: Metadata = {
  title: "Data Visibility Profiles",
};

export default function VisibilityProfilesPage() {
  return <VisibilityProfilesView />;
}
