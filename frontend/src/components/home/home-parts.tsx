import Link from "next/link";

import { Card } from "@/components/shared/glass-kit";
import { formatWeekday } from "@/lib/format-date";
import { cn } from "@/lib/utils";

// Home building blocks (UX blue-glass Home, upstream home.html 2026-11-30): glass list cards with 64px rows, the
// status pills and the one-line empty state. Colours come from theme.css only.

export const PILL = "inline-flex h-[22px] items-center rounded-pill px-2 text-xs font-medium whitespace-nowrap";

/** Overdue / due-today / quiet-days pills share one tone scale (UX: pill danger / warn / ok). */
export const TONE = {
  danger: "bg-danger-soft text-danger",
  warning: "bg-warning-soft text-warning",
  success: "bg-success-soft text-success",
  neutral: "bg-line-soft text-ink-body",
} as const;

export function Pill({ tone, children }: { tone: keyof typeof TONE; children: React.ReactNode }) {
  return <span className={cn(PILL, TONE[tone])}>{children}</span>;
}

/** A Home card: title, the count line under it, its rows (at most 4, from the server) or one empty line, and an
 *  optional note. Empty cards keep their place so the page keeps its shape. */
export function HomeCard({
  title,
  subtitle,
  empty,
  isEmpty,
  note,
  className,
  children,
}: {
  title: string;
  subtitle: React.ReactNode;
  empty: string;
  isEmpty: boolean;
  note?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <Card title={title} subtitle={subtitle} aria-label={title} className={cn("h-full", className)}>
      {isEmpty ? <p className="pt-1 pb-2 text-sm text-ink-muted">{empty}</p> : <ul className="-mx-5 -mt-1 sm:-mx-6">{children}</ul>}
      {note ? <p className="mt-3 text-xs leading-normal text-ink-muted">{note}</p> : null}
    </Card>
  );
}

/** One 64px row: an optional icon / tick-box column, the title and caption (tags under them), and on the right the
 *  amount, pills and buttons. On phones the right side drops under the text. */
export function Row({
  icon,
  main,
  caption,
  tags,
  aside,
  done = false,
}: {
  icon?: React.ReactNode;
  main: React.ReactNode;
  caption?: React.ReactNode;
  tags?: React.ReactNode;
  aside?: React.ReactNode;
  done?: boolean;
}) {
  return (
    <li
      className={cn(
        "flex min-h-16 gap-3 border-t border-line px-5 py-2.5 first:border-t-0 sm:px-6",
        tags ? "items-start" : "flex-wrap items-center md:flex-nowrap",
      )}
    >
      {icon ? <span className="grid w-5 flex-none place-items-center text-ink-muted">{icon}</span> : null}
      <div className="min-w-0 flex-1">
        <div className={cn("text-sm", done ? "text-ink-muted line-through" : "font-medium text-ink")}>{main}</div>
        {caption ? <div className="mt-0.5 text-xs text-ink-muted">{caption}</div> : null}
        {tags ? <div className="mt-1.5 flex flex-wrap gap-1.5">{tags}</div> : null}
      </div>
      {aside ? (
        <div
          className={cn(
            "flex flex-none flex-wrap items-center justify-end gap-x-2 gap-y-1.5",
            !tags && "max-md:basis-full max-md:justify-start md:max-w-[55%]",
            !tags && icon && "max-md:pl-8",
          )}
        >
          {aside}
        </div>
      ) : null}
    </li>
  );
}

/** A record name that opens the record (requirement "Links", review 2026-11-16); plain text until hovered. */
export function RecordLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="hover:text-link hover:underline">
      {children}
    </Link>
  );
}

/** A person's name never breaks inside ("Al-Mansoori"). */
export function Nb({ children }: { children: React.ReactNode }) {
  return <span className="whitespace-nowrap">{children}</span>;
}

/** "today" / "yesterday" / the weekday within a week / "18 Nov" (UX Home: relative dates in activity rows). */
export function relativeDay(iso: string, today: string, format: (iso: string) => string): string {
  const days = Math.round((Date.parse(today.slice(0, 10)) - Date.parse(iso.slice(0, 10))) / 864e5);
  if (days === 0) return "today";
  if (days === 1) return "yesterday";
  if (days > 1 && days < 7) return formatWeekday(iso);
  return format(iso);
}

export const capitalize = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
