import type { Metadata } from "next";

import { PipelineView } from "@/components/dashboard/pipeline-view";

export const metadata: Metadata = {
  title: "Sales Pipeline",
};

export default function PipelinePage() {
  return <PipelineView />;
}
