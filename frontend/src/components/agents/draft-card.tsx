"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowUpRight, Check, CircleAlert, SendHorizontal, TriangleAlert } from "lucide-react";

import { ConfirmationDialog } from "@/components/forms/confirmation-dialog";
import { ButtonSpinner } from "@/components/forms/form-primitives";
import { GatedButton } from "@/components/forms/gated-button";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import {
  CAPTURE_STATUS_LABELS,
  ENTITY_LABELS,
  useCancelCapture,
  useCapture,
  useChooseCapture,
  useConfirmCapture,
  useDraft,
  type Capture,
  type DraftEntity,
  type DraftItem,
  type DraftRecord,
} from "@/lib/api/agents";
import { ApiError } from "@/lib/api/client";
import { formatDayMonYear } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import { usePageBanner } from "@/stores/page-banner";

// A capture draft (docs/AI_AGENTS.md 6.7; designed by dev, docs/UI_REDESIGN.md): what will be saved, what is still
// missing, the questions only the user can answer, and Confirm / Cancel. Nothing is saved before Confirm.

const CARD = "rounded-card border border-glass-line bg-glass-card p-5 shadow-card backdrop-blur-[var(--blur-card)]";
const FORMS: Partial<Record<DraftEntity, string>> = { account: "/accounts/new", contact: "/contacts/new", lead: "/leads/new", opportunity: "/opportunities/new" };

function recordHref(entity: DraftEntity, r: DraftRecord): string {
  if (entity === "account") return `/accounts/${r.id}`;
  if (entity === "contact") return `/contacts/${r.id}`;
  if (entity.startsWith("lead")) return `/leads/${r.id}`;
  if (entity.startsWith("opportunity")) return `/opportunities/${r.id}`;
  if (entity === "task") return `/tasks?open=${r.id}`;
  return `/activities?search=${encodeURIComponent(r.code)}&period=all&who=all`;
}

const STATUS_TONE: Partial<Record<Capture["status"], string>> = {
  awaiting_confirmation: "bg-info-soft text-forecast-commit",
  committed: "bg-success-soft text-success",
  awaiting_user: "bg-warning-wash text-warning",
  waiting_account_approval: "bg-warning-wash text-warning",
};

export function CaptureStatusChip({ status }: { status: Capture["status"] }) {
  return (
    <span className={cn("inline-flex h-6 flex-none items-center rounded-pill px-2.5 text-xs font-medium", STATUS_TONE[status] ?? "bg-brand-wash text-ink-body")}>
      {CAPTURE_STATUS_LABELS[status]}
    </span>
  );
}

export function CaptureCard({ draft }: { draft: Capture }) {
  const card = useDraft(draft.id, draft).data ?? draft;
  const banner = usePageBanner();
  const reply = useCapture();
  const confirm = useConfirmCapture();
  const cancel = useCancelCapture();
  const choose = useChooseCapture();
  const [text, setText] = React.useState("");
  const [discarding, setDiscarding] = React.useState(false);
  const pending = reply.isPending || confirm.isPending || cancel.isPending || choose.isPending;
  const onError = (err: Error) => banner.showError(err instanceof ApiError ? err.message : "Could not update the draft.");

  const open = card.items.some((i) => i.status !== "saved") && !["committed", "cancelled", "expired", "failed"].includes(card.status);
  const toSave = card.items.filter((i) => i.status === "ready").length;
  const blocked =
    card.status === "waiting_account_approval"
      ? "Waiting for the new account to be approved."
      : card.can_confirm
        ? null
        : "Answer what is open first, or complete it in CRMpulse.";

  const send = () => {
    const t = text.trim();
    if (!t) return banner.showWarning("Type what to add or change first.");
    reply.mutate({ text: t, conversation_id: card.id }, { onSuccess: () => setText(""), onError });
  };
  const save = () =>
    confirm.mutate(card.id, {
      onSuccess: (c) => {
        const saved = c.items.filter((i) => i.record).map((i) => i.record!.code);
        if (c.status === "committed") banner.showSuccess(`Saved: ${saved.join(", ")}.`);
        else if (c.status === "waiting_account_approval") banner.showSuccess("Saved. The rest waits until the new account is approved.");
        else banner.showWarning(c.message ?? "This could not be saved yet.");
      },
      onError,
    });

  return (
    <article className={cn(CARD, "space-y-4")} aria-label={`Draft: ${card.title}`} aria-busy={pending || undefined}>
      <header className="flex flex-wrap items-center gap-2">
        <h2 className="min-w-0 flex-1 truncate text-md font-semibold text-ink">{card.title}</h2>
        <CaptureStatusChip status={card.status} />
      </header>
      {card.message ? <p className="text-sm whitespace-pre-line text-ink">{card.message}</p> : null}

      <div className="space-y-3">
        {card.items.map((item) => (
          <ItemBlock
            key={item.key}
            card={card}
            item={item}
            active={open}
            pending={pending}
            onChoose={(field, option_id) => choose.mutate({ id: card.id, item_key: item.key, field, option_id }, { onError })}
          />
        ))}
      </div>

      {open && card.can_reply ? (
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!pending) send();
          }}
        >
          <label htmlFor={`reply-${card.id}`} className="sr-only">
            Add or change something
          </label>
          <Textarea
            id={`reply-${card.id}`}
            rows={1}
            value={text}
            placeholder="Add what is missing, or say what to change…"
            className="min-h-11 flex-1"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                if (!pending) send();
              }
            }}
          />
          <Button type="submit" variant="outline" className="h-11" disabled={pending}>
            {reply.isPending ? <ButtonSpinner /> : <SendHorizontal className="size-4" />}
            Send
          </Button>
        </form>
      ) : null}

      {open ? (
        <footer className="flex flex-wrap items-center gap-2 border-t border-line-soft pt-3">
          <span className="text-xs text-ink-muted">
            {card.status === "waiting_account_approval" ? "Kept until the account is reviewed." : `Nothing is saved until you confirm. Expires ${formatDayMonYear(card.expires_at)}.`}
          </span>
          <span className="flex-1" />
          <Button variant="ghost" disabled={pending} onClick={() => setDiscarding(true)}>
            Cancel draft
          </Button>
          <GatedButton reason={blocked} disabled={pending} onClick={save}>
            {confirm.isPending ? <ButtonSpinner /> : <Check className="size-4" />}
            Confirm{toSave > 1 ? ` ${toSave} items` : ""}
          </GatedButton>
        </footer>
      ) : null}
      <ConfirmationDialog
        open={discarding}
        onOpenChange={setDiscarding}
        title="Cancel this draft?"
        message="What is not saved yet will be discarded."
        onConfirm={() =>
          cancel.mutate(card.id, {
            onSuccess: () => {
              setDiscarding(false);
              banner.showSuccess("Draft cancelled.");
            },
            onError,
          })
        }
      />
    </article>
  );
}

/** Why the item's own form can't be opened yet: it belongs to another item of this draft that isn't saved. */
function waitsFor(card: Capture, item: DraftItem): string | null {
  const refs = JSON.stringify(item.payload).match(/"item:[^"]+"/g) ?? [];
  const other = refs.map((r) => card.items.find((i) => i.key === r.slice(6, -1))).find((i) => i && !i.record);
  if (other) return `Save ${other.title || "the other item"} first.`;
  return item.status === "after_approval" ? "Waiting for the new account to be approved." : null;
}

function ItemBlock({
  card,
  item,
  active,
  pending,
  onChoose,
}: {
  card: Capture;
  item: DraftItem;
  active: boolean;
  pending: boolean;
  onChoose: (field: string, optionId: string) => void;
}) {
  const form = FORMS[item.entity];
  const editable = active && item.status !== "saved";
  const reason = waitsFor(card, item);
  return (
    <section className="rounded-control border border-line bg-surface p-4" aria-label={item.title || ENTITY_LABELS[item.entity]}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-ink-muted">{ENTITY_LABELS[item.entity]}</span>
        <h3 className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">{item.title}</h3>
        {item.record ? (
          <Link href={recordHref(item.entity, item.record)} className="inline-flex items-center gap-1 text-sm font-medium text-link hover:underline">
            {item.record.code}
            <ArrowUpRight className="size-3.5" aria-hidden />
          </Link>
        ) : item.status === "after_approval" ? (
          <span className="text-xs text-warning">After the account is approved</span>
        ) : null}
        {editable && form ? (
          reason ? (
            <GatedButton size="sm" variant="outline" reason={reason}>
              Complete in CRMpulse
            </GatedButton>
          ) : (
            <Button asChild size="sm" variant="outline">
              <Link href={`${form}?draft=${card.id}&item=${encodeURIComponent(item.key)}`}>Complete in CRMpulse</Link>
            </Button>
          )
        ) : null}
      </div>

      {item.rows.length ? (
        <dl className="mt-3 grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
          {item.rows.map((r) => (
            <div key={r.field} className="flex min-w-0 gap-2">
              <dt className="w-32 flex-none text-ink-muted">{r.label}</dt>
              <dd className="min-w-0 text-ink [overflow-wrap:anywhere]">
                {r.before !== null ? <span className="text-ink-muted line-through">{r.before}</span> : null} {r.value}
                {r.default ? <span className="ml-1.5 text-xs text-ink-muted">(default)</span> : null}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}

      {editable && item.missing.length ? (
        <div className="mt-3 space-y-2 rounded-control border border-warning-border bg-warning-wash px-3.5 py-3">
          <p className="text-xs font-semibold text-warning">Still needed</p>
          <ul className="grid gap-2 sm:grid-cols-2">
            {item.missing.map((m) => (
              <li key={m.field} className="text-sm text-ink">
                {m.options.length ? (
                  <label className="flex flex-col gap-1">
                    {m.label}
                    <NativeSelect value="" disabled={pending} onChange={(e) => e.target.value && onChoose(m.field, e.target.value)}>
                      <option value="">Choose…</option>
                      {m.options.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.label}
                        </option>
                      ))}
                    </NativeSelect>
                  </label>
                ) : (
                  m.label
                )}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {editable
        ? item.questions.map((q) => (
            <div key={q.field} className="mt-3 space-y-2">
              <p className="text-sm text-ink">{q.prompt}</p>
              <div className="flex flex-wrap gap-2">
                {q.options.map((o) => (
                  <button
                    key={o.id}
                    type="button"
                    disabled={pending}
                    onClick={() => onChoose(q.field, o.id)}
                    className="flex max-w-full flex-col items-start rounded-control border border-field-border bg-surface px-3 py-2 text-left shadow-card transition-colors hover:border-forecast-commit disabled:opacity-60"
                  >
                    <span className="text-sm font-medium text-ink">{o.label}</span>
                    {o.sub ? <span className="text-xs text-ink-muted">{o.sub}</span> : null}
                  </button>
                ))}
              </div>
            </div>
          ))
        : null}

      {[...item.problems.map((t) => ({ t, bad: true })), ...item.warnings.map((t) => ({ t, bad: false }))].map(({ t, bad }) => (
        <p key={t} className={cn("mt-3 flex items-start gap-2 text-sm", bad ? "text-danger" : "text-warning")}>
          {bad ? <CircleAlert className="mt-0.5 size-4 flex-none" aria-hidden /> : <TriangleAlert className="mt-0.5 size-4 flex-none" aria-hidden />}
          {t}
        </p>
      ))}
    </section>
  );
}
