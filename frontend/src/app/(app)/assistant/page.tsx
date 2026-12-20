import type { Metadata } from "next";

import { AssistantView } from "@/components/assistant/assistant-view";

export const metadata: Metadata = { title: "Ask CRMpulse" };

// ?draft=<id> opens a draft of the capture agent (notifications and emails link here). Next 16: searchParams arrive as
// a Promise.
export default async function AssistantPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { draft } = await searchParams;
  return <AssistantView draftId={typeof draft === "string" ? draft : undefined} />;
}
