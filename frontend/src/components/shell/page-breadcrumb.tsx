import Link from "next/link";
import { ChevronRight } from "lucide-react";

import { cn } from "@/lib/utils";

export type BreadcrumbItem = { label: string; href?: string };

// The one breadcrumb used across pages. Items with an href are links; the last
// item without an href (normally the current page) renders as plain text.
export function PageBreadcrumb({ items, plain = false }: { items: BreadcrumbItem[]; plain?: boolean }) {
  return (
    <nav aria-label="Breadcrumb" className={cn("inline-flex flex-wrap items-center gap-1.5 text-xs", !plain && "h-[26px] rounded-pill border border-surface bg-glass-soft px-3")}>
      {items.map((item, i) => (
          <span key={`${i}-${item.label}`} className="flex items-center gap-1.5">
            {i > 0 ? <ChevronRight className="size-3.5 text-field-placeholder" /> : null}
            {item.href ? (
              <Link href={item.href} className="font-medium text-link hover:underline">
                {item.label}
              </Link>
            ) : (
              <span className={cn("font-medium", plain ? "text-ink-muted" : "text-forecast-commit")}>{item.label}</span>
            )}
          </span>
      ))}
    </nav>
  );
}
