"use client";

import * as React from "react";
import { Lock, Pencil } from "lucide-react";

import { ButtonSpinner } from "@/components/forms/form-primitives";
import { GatedButton } from "@/components/forms/gated-button";
import { FormSection } from "@/components/opportunities/record-parts";
import { Button } from "@/components/ui/button";

// Inline section editing on record pages (user decision 2026-12-03; opportunities, leads, accounts): each Overview
// card has its own pencil; pressing it turns only that card into inputs with Save / Cancel inside it. One card at a
// time, so a half-edited section is never lost by opening another. The header's Edit button is gone; the full Edit page route stays for later.

const OTHER_OPEN = "Save or cancel the section you are editing first.";

/** Which section is being edited, and why the other pencils are unavailable meanwhile. */
export function useSectionEdit<K extends string>() {
  const [editing, setEditing] = React.useState<K | null>(null);
  return {
    editing,
    start: (key: K) => setEditing(key),
    done: () => setEditing(null),
    blocked: (key: K): string | null => (editing && editing !== key ? OTHER_OPEN : null),
  };
}

export type SectionEdit = { label: string; reason: string | null; onEdit: () => void };

/** The pencil in a card's heading; a lock with the reason when the section can't be edited. It may sit inside a
 *  collapsible card's <summary>, so its clicks never toggle the card. */
export function SectionEditButton({ edit }: { edit: SectionEdit }) {
  return (
    // Stops the <summary> toggle only; the button inside handles clicks and keys.
    <span className="inline-flex" onClick={(e) => e.preventDefault()}>
      <GatedButton
        type="button"
        variant="ghost"
        size="icon-sm"
        reason={edit.reason}
        aria-label={edit.label}
        title={edit.reason ? undefined : edit.label}
        onClick={edit.onEdit}
      >
        {edit.reason ? <Lock className="size-3.5" /> : <Pencil className="size-3.5" />}
      </GatedButton>
    </span>
  );
}

/** A card in edit mode: the section's fields, then Cancel and Save at its foot. Saving with nothing changed shows
 *  why on the button; missing required fields are marked by the form itself. */
export function InlineSectionForm({
  n,
  title,
  note,
  label,
  onSubmit,
  onCancel,
  pending,
  saveReason,
  children,
}: {
  n?: number;
  title: string;
  note?: React.ReactNode;
  label: string;
  onSubmit: () => void;
  onCancel: () => void;
  pending: boolean;
  saveReason: string | null;
  children: React.ReactNode;
}) {
  const ref = React.useRef<HTMLFormElement>(null);
  React.useEffect(() => {
    ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, []);
  return (
    <form
      ref={ref}
      aria-label={label}
      onSubmit={(e) => {
        e.preventDefault();
        if (!saveReason) onSubmit();
      }}
    >
      <FormSection n={n} idPrefix="sec" title={title} note={note} highlight>
        {children}
        <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-4">
          <Button type="button" variant="ghost" disabled={pending} onClick={onCancel}>
            Cancel
          </Button>
          <GatedButton type="submit" reason={saveReason} disabled={pending}>
            {pending ? <ButtonSpinner /> : null}
            Save
          </GatedButton>
        </div>
      </FormSection>
    </form>
  );
}
