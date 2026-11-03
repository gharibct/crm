"use client";

import * as React from "react";
import { Info, Loader2, Lock, type LucideIcon } from "lucide-react";

import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

// Inline spinner for a submit/save button's own label while its request is
// in flight — pair with `disabled={mutation.isPending}` on the same button.
export function ButtonSpinner() {
  return <Loader2 className="size-4 animate-spin" />;
}

export function SectionCard({
  icon: Icon,
  title,
  children,
  aside,
}: {
  icon: LucideIcon;
  // ReactNode (not just string) so a caller can swap the title for an inline rename input.
  title: React.ReactNode;
  children: React.ReactNode;
  aside?: React.ReactNode;
}) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-8 shadow-sm">
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-3 text-xl font-bold text-slate-900">
          <Icon className="size-5 text-slate-700" />
          {title}
        </h2>
        {aside}
      </div>
      <div className="mt-7">{children}</div>
    </section>
  );
}

export function Field({
  label,
  htmlFor,
  badge,
  hint,
  error,
  children,
  className,
  required,
}: {
  label: string;
  htmlFor?: string;
  badge?: React.ReactNode;
  hint?: string;
  // Renders a red "*" after the label for fields the form cannot submit without.
  required?: boolean;
  // Field-level validation message — shown in place of `hint` when present.
  // Purely presentational (no aria-invalid/border wiring on the control
  // itself, since Field wraps arbitrary children); pair with a page banner
  // for visibility per the app's notification standard.
  error?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      <div className="flex items-center justify-between">
        <Label
          htmlFor={htmlFor}
          className="text-sm font-bold tracking-wide text-slate-800"
        >
          {label}
          {required ? (
            <span className="ml-0.5 text-red-500" aria-hidden="true">
              *
            </span>
          ) : null}
        </Label>
        {badge}
      </div>
      <div className="mt-2 flex items-center gap-2">
        <div className="min-w-0 flex-1">{children}</div>
      </div>
      {error ? (
        <p className="mt-1.5 text-xs font-medium text-red-600">{error}</p>
      ) : hint ? (
        <p className="mt-1.5 text-xs text-slate-400 italic">{hint}</p>
      ) : null}
    </div>
  );
}

export function MandatoryBadge() {
  return (
    <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-bold tracking-wider text-slate-600 uppercase">
      Mandatory
    </span>
  );
}

// "ⓘ Explain" pill that opens a popover explaining a field's options — content is
// passed in (e.g. from a backend reference endpoint) so it can change without a code deploy.
export function FieldInfoButton({
  ariaLabel,
  entries,
}: {
  ariaLabel: string;
  entries: { label: string; description: string | string[] }[];
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={ariaLabel}
          className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-[5px] rounded-[13px] border border-chip-border bg-chip-bg px-[9px] text-xs font-normal text-chip-fg transition-colors hover:border-chip-hover-border hover:bg-chip-hover-bg hover:text-chip-hover-fg"
        >
          <Info className="size-3.5" />
          Explain
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-96 text-xs text-slate-600">
        <dl className="flex flex-col gap-3">
          {entries.map((entry) => (
            <div key={entry.label}>
              <dt className="w-fit rounded-full bg-label-pill px-2.5 py-0.5 text-[11px] font-bold text-white">
                {entry.label}
              </dt>
              <dd className="mt-1">
                {Array.isArray(entry.description) ? (
                  <ul className="flex list-disc flex-col gap-1 pl-4">
                    {entry.description.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                ) : (
                  entry.description
                )}
              </dd>
            </div>
          ))}
        </dl>
      </PopoverContent>
    </Popover>
  );
}

export function AutoBadge({ label = "Auto" }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 text-[10px] font-bold tracking-wider text-slate-500 uppercase">
      <Lock className="size-2.5" />
      {label}
    </span>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  className,
  activeClassName,
  disabled,
}: {
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
  activeClassName?: string;
  disabled?: boolean;
}) {
  return (
    <div
      role="radiogroup"
      aria-disabled={disabled || undefined}
      className={cn(
        "inline-flex h-11 items-center gap-1 rounded-lg border border-field-border bg-field-bg p-1",
        disabled && "border-field-disabled-border bg-field-disabled-bg",
        className
      )}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          disabled={disabled}
          onClick={() => onChange(option.value)}
          className={cn(
            "h-full rounded-md px-4 text-sm font-semibold whitespace-nowrap transition-colors",
            disabled && "cursor-not-allowed",
            value === option.value
              ? (activeClassName ?? "bg-white text-slate-900 shadow-sm ring-1 ring-slate-200")
              : disabled
                ? "text-slate-400"
                : "text-slate-500 hover:text-slate-800"
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
