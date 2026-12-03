"use client";

import * as React from "react";
import { useRouter } from "next/navigation";

import { api, ApiError } from "@/lib/api/client";
import { EmptyState } from "@/components/forms/empty-state";

/** Old /initiatives/<id> links (bookmarks, notifications) after the split into Leads and Opportunities (decision
 *  2026-11-27). The migration kept every record's id, so the id is looked up as an opportunity, then as a lead, and
 *  the browser is sent to the module that has it. */
export function LegacyRecordRedirect({ id, suffix = "" }: { id: string; suffix?: string }) {
  const router = useRouter();
  const [missing, setMissing] = React.useState(false);

  React.useEffect(() => {
    let cancelled = false;
    async function resolve() {
      for (const target of ["opportunities", "leads"] as const) {
        try {
          await api.get(`/${target}/${id}`);
          if (!cancelled) router.replace(`/${target}/${id}${suffix}`);
          return;
        } catch (error) {
          if (!(error instanceof ApiError) || error.status !== 404) throw error;
        }
      }
      if (!cancelled) setMissing(true);
    }
    void resolve();
    return () => {
      cancelled = true;
    };
  }, [id, suffix, router]);

  if (missing) {
    return <EmptyState>This link pointed at a Sales Initiative that no longer exists or isn&apos;t visible to you.</EmptyState>;
  }
  return null;
}
