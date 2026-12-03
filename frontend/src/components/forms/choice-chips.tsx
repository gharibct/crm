"use client";

import * as React from "react";
import { Check, Plus, type LucideIcon } from "lucide-react";

import { cn } from "@/lib/utils";

// Pill / tile buttons for picking from a short list without a dropdown (activity type,
// purpose, people present, due presets, task templates). `multiple` toggles values; the
// single mode re-clicking the chosen value keeps it chosen unless `allowEmpty`.
export type ChoiceOption<T extends string> = { value: T; label: string; icon?: LucideIcon; title?: string };

type Common<T extends string> = {
  options: readonly ChoiceOption<T>[];
  disabled?: boolean;
  /** "tile": larger rounded-rectangle buttons (activity types); default pills. */
  size?: "pill" | "tile";
  ariaLabel: string;
  className?: string;
};

type Single<T extends string> = Common<T> & { multiple?: false; value: T | null; onChange: (value: T | null) => void; allowEmpty?: boolean };
type Multiple<T extends string> = Common<T> & { multiple: true; value: readonly T[]; onChange: (value: T[]) => void };

export function ChoiceChips<T extends string>(props: Single<T> | Multiple<T>) {
  const { options, disabled, size = "pill", ariaLabel, className } = props;
  const isOn = (v: T) => (props.multiple ? props.value.includes(v) : props.value === v);
  const toggle = (v: T) => {
    if (props.multiple) {
      props.onChange(props.value.includes(v) ? props.value.filter((x) => x !== v) : [...props.value, v]);
    } else {
      props.onChange(props.value === v && props.allowEmpty ? null : v);
    }
  };
  return (
    <div role={props.multiple ? "group" : "radiogroup"} aria-label={ariaLabel} className={cn("flex flex-wrap gap-2", className)}>
      {options.map((o) => {
        const on = isOn(o.value);
        const Icon = o.icon;
        return (
          <button
            key={o.value}
            type="button"
            role={props.multiple ? "checkbox" : "radio"}
            aria-checked={on}
            title={o.title}
            disabled={disabled}
            onClick={() => toggle(o.value)}
            className={cn(
              "inline-flex items-center gap-1.5 border text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60",
              size === "tile" ? "h-11 rounded-lg px-3" : "h-8 rounded-full px-3",
              on ? "border-brand bg-brand text-white" : "border-field-border bg-field-bg text-ink-body hover:border-brand-border hover:bg-brand-wash"
            )}
          >
            {Icon ? <Icon className="size-4" /> : props.multiple ? on ? <Check className="size-3.5" /> : <Plus className="size-3.5" /> : null}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
