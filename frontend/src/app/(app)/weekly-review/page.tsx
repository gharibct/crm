import type { Metadata } from "next";

import { WeeklyReviewView } from "@/components/agents/weekly-review-view";

export const metadata: Metadata = { title: "Weekly review" };

export default async function WeeklyReviewPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { view } = await searchParams;
  return <WeeklyReviewView initialView={view === "team" ? "team" : "mine"} />;
}
