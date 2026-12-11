"use client";

import Link from "next/link";
import { AlertTriangle, CalendarX, Lock, SearchX, type LucideIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { ApiError } from "@/lib/api/client";
import { cn } from "@/lib/utils";
import { homeRouteFor } from "@/lib/menu-config";
import { usePermissions } from "@/stores/session";

type ErrorKind = "forbidden" | "not-found" | "no-financial-year" | "generic";

const KIND_CONTENT: Record<ErrorKind, { icon: LucideIcon; title: string; description: string }> = {
  forbidden: {
    icon: Lock,
    title: "Access Denied",
    description: "You don't have access to this record.",
  },
  "not-found": {
    icon: SearchX,
    title: "Not Found",
    description: "This record doesn't exist or may have been removed.",
  },
  "no-financial-year": {
    icon: CalendarX,
    title: "Financial year not set up",
    description:
      "Home and dashboards need a financial year. Ask an administrator to add one in Configuration, then try again.",
  },
  generic: {
    icon: AlertTriangle,
    title: "Something went wrong",
    description: "This page couldn't be loaded.",
  },
};

function errorKind(error: unknown): ErrorKind {
  if (error instanceof ApiError) {
    if (error.status === 403) return "forbidden";
    if (error.status === 404) return "not-found";
    if (error.code === "NO_FINANCIAL_YEAR") return "no-financial-year";
  }
  return "generic";
}

// Full-page replacement for a screen's primary query when it errors, instead
// of the previous silent fallback (e.g. an empty title/table with no
// indication anything went wrong).
export function QueryErrorState({
  error,
  onRetry,
  className,
}: {
  error: unknown;
  onRetry?: () => void;
  className?: string;
}) {
  const kind = errorKind(error);
  const permissions = usePermissions();
  const { icon: Icon, title, description } = KIND_CONTENT[kind];

  return (
    <div
      className={cn(
        "mx-auto flex max-w-7xl flex-col items-center gap-3 rounded-card border border-glass-line bg-glass-card shadow-card backdrop-blur-[var(--blur-card)] py-20 text-center shadow-sm",
        className
      )}
    >
      <Icon className="size-10 text-field-placeholder" />
      <div>
        <h1 className="text-xl font-bold text-ink">{title}</h1>
        <p className="mt-1 text-ink-muted">{description}</p>
      </div>
      <div className="mt-2 flex gap-2">
        {(kind === "generic" || kind === "no-financial-year") && onRetry ? (
          <Button variant="outline" onClick={onRetry}>
            Try again
          </Button>
        ) : null}
        <Button asChild variant={kind === "generic" || kind === "no-financial-year" ? "default" : "outline"}>
          <Link href={homeRouteFor(permissions)}>Back to home</Link>
        </Button>
      </div>
    </div>
  );
}
