import type { Metadata } from "next";

import { PlanningView } from "@/components/planning/planning-view";

export const metadata: Metadata = {
  title: "Sales Business Planning",
};

export default function PlanningPage() {
  return <PlanningView />;
}
