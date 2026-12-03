import { cn } from "@/lib/utils";
import type { OrderStatus } from "@/lib/api/orders";

// Draft → Open → Completed (OrderConfirm design). A Cancelled order has left the path, so it shows a
// single note instead of the steps.

const STEPS = [
  { status: "Draft", label: "Draft", note: "waiting for PO" },
  { status: "Open", label: "Open", note: "counts in customer value" },
  { status: "Completed", label: "Completed", note: "" },
] as const;

export function OrderProgress({ status }: { status: OrderStatus }) {
  if (status === "Cancelled") {
    return <p className="rounded-lg bg-surface-subtle px-3 py-1.5 text-xs font-semibold text-ink-muted">Cancelled: this order no longer counts in customer value.</p>;
  }
  const at = STEPS.findIndex((s) => s.status === status);
  return (
    <ol aria-label="Order progress" className="flex gap-1.5">
      {STEPS.map((s, i) => {
        const done = i < at || status === "Completed";
        const current = i === at && status !== "Completed";
        return (
          <li
            key={s.status}
            aria-current={current ? "step" : undefined}
            className={cn(
              "flex flex-1 items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs",
              current ? "bg-brand-wash font-bold text-brand" : "font-medium text-ink-muted"
            )}
          >
            <span
              aria-hidden
              className={cn(
                "flex size-5 flex-none items-center justify-center rounded-full text-2xs font-bold",
                current ? "bg-brand text-white" : done ? "bg-brand-soft text-brand-dark" : "bg-line-soft text-ink-muted"
              )}
            >
              {done ? "✓" : i + 1}
            </span>
            <span className="min-w-0">
              {s.label}
              {s.note ? <span className="hidden font-normal sm:inline"> · {s.note}</span> : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
