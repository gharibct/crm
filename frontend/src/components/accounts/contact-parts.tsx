import { initialsOf } from "@/components/shared/glass-kit";
import type { Contact } from "@/lib/api/accounts";
import { cn } from "@/lib/utils";

// Small pieces of the redesigned Contacts screens (contacts.html): role and status chips, the initials avatar
// with name and title line. Shared by the Contacts list, its detail panel and the account / contact records.

export const CHIP = "inline-flex h-5 flex-none items-center rounded-badge px-[7px] text-2xs font-semibold tracking-[.01em] whitespace-nowrap";

/** Account role chip; key roles (e.g. Decision maker) in the info colour, the rest neutral. */
export function RoleChip({ role, keyRole }: { role: string; keyRole: boolean }) {
  if (!role) return <span className="text-xs text-ink-muted">No role</span>;
  return (
    <span className={cn(CHIP, keyRole ? "bg-status-opportunity-bg text-status-opportunity-fg" : "bg-brand-wash text-ink-body")}>{role}</span>
  );
}

export function ContactStatusChip({ status }: { status: Contact["status"] }) {
  return (
    <span className={cn(CHIP, status === "Active" ? "bg-success-soft text-success" : "bg-field-disabled-bg text-ink-muted")}>{status}</span>
  );
}

export function ContactAvatar({ name, size = "md" }: { name: string; size?: "md" | "lg" }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-grid flex-none place-items-center rounded-full bg-brand-soft font-semibold text-brand",
        size === "lg" ? "size-12 text-md" : "size-[30px] text-2xs",
      )}
    >
      {initialsOf(name)}
    </span>
  );
}

/** Avatar, name and "title · department" (the redesign's `.own` block). */
export function ContactLine({ c }: { c: Contact }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <ContactAvatar name={c.full_name} />
      <div className="min-w-0">
        <div className="truncate font-medium text-ink">{c.full_name}</div>
        <div className="mt-0.5 truncate text-xs text-ink-muted">{[c.designation, c.department].filter(Boolean).join(" · ") || "No designation"}</div>
      </div>
    </div>
  );
}
