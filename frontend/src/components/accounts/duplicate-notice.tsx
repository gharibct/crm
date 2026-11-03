"use client";

import Link from "next/link";

import type { Duplicate } from "@/lib/api/accounts";

/** Potential duplicates found before creation; the user reviews them and may save anyway. */
export function DuplicateNotice({ duplicates, hrefBase }: { duplicates: Duplicate[]; hrefBase: string }) {
  if (!duplicates.length) return null;
  return (
    <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
      <p className="font-semibold">Possible duplicates — review before saving:</p>
      <ul className="mt-1 list-disc pl-5">
        {duplicates.map((d) => (
          <li key={d.id}>
            <Link href={`${hrefBase}/${d.id}`} target="_blank" className="font-medium underline">
              {d.name}
            </Link>{" "}
            ({d.code}, {d.status}) — {d.reason}
            {d.detail ? ` · ${d.detail}` : ""}
          </li>
        ))}
      </ul>
      <p className="mt-1 text-xs">Save again to create the record anyway.</p>
    </div>
  );
}
