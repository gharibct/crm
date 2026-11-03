"use client";

import Link from "next/link";
import { FileSpreadsheet } from "lucide-react";

import { Card, LoadingState, PageShell } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { useReportCatalogue } from "@/lib/api/analytics";

/** Reports Catalogue: the predefined CRM V1 reports, grouped. */
export function ReportsView() {
  const catalogue = useReportCatalogue();
  const groups = [...new Set((catalogue.data ?? []).map((r) => r.group))];
  return (
    <PageShell crumbs={[{ label: "Reports" }]} title="Reports" subtitle="Predefined reports using the same definitions as the dashboards. Every report exports to Excel.">
      {catalogue.isLoading ? (
        <LoadingState />
      ) : catalogue.isError ? (
        <QueryErrorState error={catalogue.error} onRetry={() => catalogue.refetch()} />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {groups.map((g) => (
            <Card key={g} title={g}>
              <ul className="space-y-3">
                {catalogue.data!.filter((r) => r.group === g).map((r) => (
                  <li key={r.id}>
                    <Link href={`/reports/${r.id}`} className="flex gap-3 rounded-lg p-2 hover:bg-slate-50">
                      <FileSpreadsheet className="mt-0.5 size-5 shrink-0 text-highlight" />
                      <span>
                        <span className="block font-semibold text-slate-900">{r.title}</span>
                        <span className="text-sm text-slate-500">{r.description}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}
    </PageShell>
  );
}
