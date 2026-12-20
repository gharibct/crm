import type { Metadata } from "next";

import { ConsentView } from "@/components/oauth/consent-view";
import { AuthGuard } from "@/components/shell/auth-guard";
import { APP_NAME } from "@/lib/app-config";

export const metadata: Metadata = {
  title: `Connect Claude | ${APP_NAME}`,
};

export default async function ConsentPage({ searchParams }: { searchParams: Promise<{ req?: string | string[] }> }) {
  const { req } = await searchParams;
  return (
    <AuthGuard>
      <ConsentView req={typeof req === "string" ? req : ""} />
    </AuthGuard>
  );
}
