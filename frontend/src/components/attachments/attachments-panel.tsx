"use client";

import * as React from "react";
import { Download, Loader2, Paperclip, Trash2, Upload } from "lucide-react";

import { ConfirmationDialog } from "@/components/forms/confirmation-dialog";
import { GatedButton } from "@/components/forms/gated-button";
import { LoadingState } from "@/components/shared/page-shell";
import { QueryErrorState } from "@/components/shared/query-error-state";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/lib/api/client";
import {
  ATTACHMENT_ACCEPT,
  formatFileSize,
  openAttachment,
  useAttachments,
  useDeleteAttachment,
  useUploadAttachment,
  type Attachment,
} from "@/lib/api/attachments";
import { formatDayMonYear } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import { useSession } from "@/stores/session";
import { usePageBanner } from "@/stores/page-banner";

const errorMessage = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);

// Mirrors the server rule in endpoints/attachments.py (uploader or an oversight
// role); the server enforces it.
const OVERSIGHT = ["ADMIN", "SALES_HEAD"];
const REMOVE_REASON = "Only the uploader, the Sales Head or an Administrator can remove this file.";

// File kinds for the full layout's filter, derived from the extension (attachments
// have no category). Keep in step with ATTACHMENT_ACCEPT.
type Kind = "documents" | "sheets" | "slides" | "images";
const KINDS: { kind: Kind; label: string; ext: string[] }[] = [
  { kind: "documents", label: "Documents", ext: ["pdf", "doc", "docx", "txt"] },
  { kind: "sheets", label: "Spreadsheets", ext: ["xls", "xlsx", "csv"] },
  { kind: "slides", label: "Presentations", ext: ["ppt", "pptx"] },
  { kind: "images", label: "Images", ext: ["png", "jpg", "jpeg"] },
];
const extOf = (name: string) => name.split(".").pop()?.toLowerCase() ?? "";
const kindOf = (name: string): Kind | undefined => KINDS.find((k) => k.ext.includes(extOf(name)))?.kind;
const TILE: Record<string, string> = {
  pdf: "bg-file-pdf-bg text-file-pdf-fg",
  doc: "bg-file-doc-bg text-file-doc-fg",
  docx: "bg-file-doc-bg text-file-doc-fg",
  txt: "bg-file-doc-bg text-file-doc-fg",
  xls: "bg-file-sheet-bg text-file-sheet-fg",
  xlsx: "bg-file-sheet-bg text-file-sheet-fg",
  csv: "bg-file-sheet-bg text-file-sheet-fg",
  ppt: "bg-file-slides-bg text-file-slides-fg",
  pptx: "bg-file-slides-bg text-file-slides-fg",
};

// Drop-in file list + uploader for any entity that registered with the backend
// attachments service. Uploads happen immediately, so the entity must already
// exist (render it only for a saved record). `readOnly` hides upload and remove; `removeLock` keeps upload but
// disables remove with that reason (e.g. a Closed Won opportunity).
// `variant="full"` is the redesign 2026-11 layout for detail-page tabs (drop zone,
// file-type filter, file tiles); "compact" suits drawers.
export function AttachmentsPanel({
  entityType,
  entityId,
  readOnly = false,
  removeLock = null,
  variant = "compact",
  description,
}: {
  entityType: string;
  entityId: string;
  readOnly?: boolean;
  removeLock?: string | null;
  variant?: "compact" | "full";
  // Full layout only: one line under the heading.
  description?: string;
}) {
  const query = useAttachments(entityType, entityId);
  const upload = useUploadAttachment(entityType, entityId);
  const remove = useDeleteAttachment(entityType, entityId);
  const me = useSession((s) => s.user);
  const banner = usePageBanner();
  const [removing, setRemoving] = React.useState<Attachment | null>(null);

  const removeReason = (a: Attachment): string | null =>
    removeLock ??
    (!me || (a.uploaded_by !== me.id && !OVERSIGHT.includes(me.role.code)) ? REMOVE_REASON : null);

  const uploadFiles = async (files: File[]) => {
    for (const file of files) {
      try {
        await upload.mutateAsync(file);
        banner.showSuccess(`${file.name} uploaded.`);
      } catch (err) {
        banner.showError(errorMessage(err, `Could not upload ${file.name}.`));
      }
    }
  };

  const confirmRemove = () => {
    const a = removing;
    setRemoving(null);
    if (!a) return;
    remove.mutate(a.id, {
      onSuccess: () => banner.showSuccess(`${a.file_name} removed.`),
      onError: (err) => banner.showError(errorMessage(err, "Could not remove the file.")),
    });
  };

  const onOpen = (a: Attachment) =>
    openAttachment(a).catch((err) => banner.showError(errorMessage(err, "Could not open the file.")));

  const props = {
    query,
    readOnly,
    uploading: upload.isPending,
    removingPending: remove.isPending,
    uploadFiles,
    onOpen,
    onRemove: setRemoving,
    removeReason,
  };

  return (
    <>
      {variant === "full" ? <FullLayout {...props} description={description} /> : <CompactLayout {...props} />}
      <ConfirmationDialog
        open={!!removing}
        onOpenChange={(open) => (open ? undefined : setRemoving(null))}
        title="Remove file"
        message={
          <>
            Remove <b>{removing?.file_name}</b>? The file is deleted for everyone and can&apos;t be restored.
          </>
        }
        confirmLabel="Remove"
        onConfirm={confirmRemove}
      />
    </>
  );
}

type LayoutProps = {
  query: ReturnType<typeof useAttachments>;
  readOnly: boolean;
  uploading: boolean;
  removingPending: boolean;
  uploadFiles: (files: File[]) => Promise<void>;
  onOpen: (a: Attachment) => void;
  onRemove: (a: Attachment) => void;
  removeReason: (a: Attachment) => string | null;
};

function CompactLayout({ query, readOnly, uploading, removingPending, uploadFiles, onOpen, onRemove, removeReason }: LayoutProps) {
  const { data: attachments = [], isPending, isError, error } = query;
  const inputRef = React.useRef<HTMLInputElement>(null);
  const onPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    void uploadFiles(files);
  };

  return (
    <section aria-label="Attachments" className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-sm font-bold tracking-wide text-ink">
          <Paperclip className="size-4" />
          Attachments
        </h3>
        {readOnly ? null : (
          <>
            <input ref={inputRef} type="file" multiple accept={ATTACHMENT_ACCEPT} className="hidden" onChange={onPick} />
            <Button type="button" variant="secondary" disabled={uploading} onClick={() => inputRef.current?.click()}>
              {uploading ? <Loader2 className="size-4 animate-spin" /> : <Paperclip className="size-4" />}
              Add file
            </Button>
          </>
        )}
      </div>

      {isError ? (
        <p className="text-sm text-red-600">{errorMessage(error, "Could not load attachments.")}</p>
      ) : isPending ? (
        <p className="text-sm text-ink-muted">Loading…</p>
      ) : attachments.length === 0 ? (
        <p className="text-sm text-ink-muted">No attachments.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line-soft text-sm text-ink-body">
          {attachments.map((a) => (
            <li key={a.id} className="flex items-center gap-3 py-2.5">
              <span className="min-w-0 flex-1 truncate">{a.file_name}</span>
              <span className="text-xs text-field-placeholder">{formatFileSize(a.file_size)}</span>
              <button type="button" onClick={() => onOpen(a)} className="font-semibold text-link hover:underline">
                View
              </button>
              {!readOnly && !removeReason(a) ? (
                <button
                  type="button"
                  aria-label={`Remove ${a.file_name}`}
                  disabled={removingPending}
                  onClick={() => onRemove(a)}
                  className="text-field-placeholder hover:text-red-600"
                >
                  <Trash2 className="size-4" />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function FullLayout({
  query,
  readOnly,
  uploading,
  removingPending,
  uploadFiles,
  onOpen,
  onRemove,
  removeReason,
  description,
}: LayoutProps & { description?: string }) {
  const attachments = React.useMemo(() => query.data ?? [], [query.data]);
  const [kind, setKind] = React.useState<Kind | "all">("all");
  const [dragging, setDragging] = React.useState(false);
  const inputId = React.useId();

  const counts = React.useMemo(() => {
    const c = new Map<Kind, number>();
    for (const a of attachments) {
      const k = kindOf(a.file_name);
      if (k) c.set(k, (c.get(k) ?? 0) + 1);
    }
    return c;
  }, [attachments]);
  const shown = kind === "all" ? attachments : attachments.filter((a) => kindOf(a.file_name) === kind);

  const onPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    void uploadFiles(files);
  };
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (!uploading) void uploadFiles(Array.from(e.dataTransfer.files));
  };

  const chip = (on: boolean) =>
    cn(
      "inline-flex h-8 items-center gap-[7px] rounded-pill border px-3.5 text-sm",
      on ? "border-brand bg-brand font-semibold text-white" : "border-line bg-glass-soft text-ink-body hover:text-ink"
    );

  return (
    <section aria-label="Attachments" className="flex flex-col gap-4 rounded-card border border-glass-line bg-glass-card p-5 shadow-card backdrop-blur-[var(--blur-card)] sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-md font-semibold text-ink">Attachments</h2>
          {description ? <p className="mt-1 text-xs text-ink-muted">{description}</p> : null}
        </div>
        {attachments.length > 0 ? (
          <div role="group" aria-label="Filter by file type" className="flex flex-wrap gap-1.5">
            <button type="button" aria-pressed={kind === "all"} onClick={() => setKind("all")} className={chip(kind === "all")}>
              All <span className="tabular-nums opacity-80">{attachments.length}</span>
            </button>
            {KINDS.filter((k) => counts.has(k.kind)).map((k) => (
              <button key={k.kind} type="button" aria-pressed={kind === k.kind} onClick={() => setKind(k.kind)} className={chip(kind === k.kind)}>
                {k.label} <span className="tabular-nums opacity-80">{counts.get(k.kind)}</span>
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {readOnly ? null : (
        <label
          htmlFor={inputId}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={cn(
            "grid cursor-pointer place-items-center gap-1.5 rounded-tile border-[1.5px] border-dashed px-4 py-8 text-center text-sm text-ink-muted transition-colors hover:border-forecast-commit hover:text-forecast-commit",
            dragging ? "border-forecast-commit bg-info-soft text-forecast-commit" : "border-table-header-border bg-field-disabled-bg",
            uploading && "cursor-wait opacity-75"
          )}
        >
          {uploading ? <Loader2 className="size-[22px] animate-spin" aria-hidden /> : <Upload className="size-[22px]" aria-hidden />}
          {uploading ? (
            <b className="font-medium text-forecast-commit">Uploading…</b>
          ) : (
            <>
              <span>
                Drop files here or <b className="font-medium text-forecast-commit">browse</b>
              </span>
              <small className="text-xs">PDF, Word, Excel, PowerPoint, CSV, text or images</small>
            </>
          )}
          <input id={inputId} type="file" multiple accept={ATTACHMENT_ACCEPT} className="sr-only" disabled={uploading} onChange={onPick} />
        </label>
      )}

      {query.isPending ? (
        <LoadingState />
      ) : query.isError ? (
        <QueryErrorState error={query.error} onRetry={() => query.refetch()} />
      ) : shown.length === 0 ? (
        <p className="px-3 pt-1 pb-2 text-center text-sm text-ink-muted">
          {attachments.length === 0
            ? "No attachments yet."
            : `No ${KINDS.find((k) => k.kind === kind)?.label.toLowerCase()} attached.`}
        </p>
      ) : (
        <ul>
          {shown.map((a) => {
            const ext = extOf(a.file_name);
            const reason = removeReason(a);
            return (
              <li key={a.id} className="grid grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-3.5 border-t border-line py-3 first:border-t-0 first:pt-0">
                <span
                  aria-hidden
                  className={cn(
                    "flex size-10 items-center justify-center rounded-control text-2xs font-semibold uppercase",
                    TILE[ext] ?? "bg-brand-soft text-brand-dark"
                  )}
                >
                  {ext || "file"}
                </span>
                <span className="min-w-0">
                  <button type="button" onClick={() => onOpen(a)} className="block max-w-full truncate text-left text-sm font-medium text-ink hover:underline">
                    {a.file_name}
                  </button>
                  <span className="block text-xs text-ink-muted tabular-nums">
                    {[formatFileSize(a.file_size), a.uploaded_by_name, formatDayMonYear(a.created_at)].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span className="flex gap-1">
                  <Button type="button" variant="outline" size="icon" aria-label={`Download ${a.file_name}`} onClick={() => onOpen(a)}>
                    <Download className="size-4" />
                  </Button>
                  {readOnly ? null : (
                    <GatedButton
                      type="button"
                      variant="outline"
                      size="icon"
                      reason={reason}
                      aria-label={`Remove ${a.file_name}`}
                      disabled={removingPending}
                      onClick={() => onRemove(a)}
                    >
                      <Trash2 className="size-4" />
                    </GatedButton>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
