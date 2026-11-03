"use client";

import * as React from "react";
import { Download, Loader2, Paperclip, Trash2, Upload } from "lucide-react";

import { ConfirmationDialog } from "@/components/forms/confirmation-dialog";
import { EmptyState } from "@/components/forms/empty-state";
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
// exist (render it only for a saved record). `readOnly` hides upload and remove.
// `variant="full"` is the redesign 2026-11 layout for detail-page tabs (drop zone,
// file-type filter, file tiles); "compact" suits drawers.
export function AttachmentsPanel({
  entityType,
  entityId,
  readOnly = false,
  variant = "compact",
  description,
}: {
  entityType: string;
  entityId: string;
  readOnly?: boolean;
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
    !me || (a.uploaded_by !== me.id && !OVERSIGHT.includes(me.role.code)) ? REMOVE_REASON : null;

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
        <h3 className="flex items-center gap-2 text-sm font-bold tracking-wide text-slate-800">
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
        <p className="text-sm text-slate-500">Loading…</p>
      ) : attachments.length === 0 ? (
        <p className="text-sm text-slate-500">No attachments.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-slate-100 text-sm text-slate-700">
          {attachments.map((a) => (
            <li key={a.id} className="flex items-center gap-3 py-2.5">
              <span className="min-w-0 flex-1 truncate">{a.file_name}</span>
              <span className="text-xs text-slate-400">{formatFileSize(a.file_size)}</span>
              <button type="button" onClick={() => onOpen(a)} className="font-semibold text-link hover:underline">
                View
              </button>
              {!readOnly && !removeReason(a) ? (
                <button
                  type="button"
                  aria-label={`Remove ${a.file_name}`}
                  disabled={removingPending}
                  onClick={() => onRemove(a)}
                  className="text-slate-400 hover:text-red-600"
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
      "h-7.5 rounded-full border px-3 text-[13px] font-semibold",
      on ? "border-brand bg-brand text-white" : "border-line bg-surface text-ink-body hover:border-field-hover-border"
    );

  return (
    <section aria-label="Attachments" className="flex flex-col gap-3.5 rounded-xl border border-line bg-surface px-5 pt-4 pb-5">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div>
          <h2 className="text-[15px] font-semibold text-ink">Attachments</h2>
          {description ? <p className="text-xs text-ink-muted">{description}</p> : null}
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
            "flex cursor-pointer items-center justify-center gap-2.5 rounded-[10px] border-2 border-dashed p-4.5 text-sm text-brand-dark",
            dragging ? "border-brand bg-brand-soft" : "border-brand-border bg-brand-wash",
            uploading && "cursor-wait opacity-75"
          )}
        >
          {uploading ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <Upload className="size-5" aria-hidden />}
          <span>
            {uploading ? (
              <b>Uploading…</b>
            ) : (
              <>
                <b>Drop files here</b> or <span className="underline">browse</span>
                <span className="text-ink-muted"> · PDF, Word, Excel, PowerPoint, CSV, text or images</span>
              </>
            )}
          </span>
          <input id={inputId} type="file" multiple accept={ATTACHMENT_ACCEPT} className="sr-only" disabled={uploading} onChange={onPick} />
        </label>
      )}

      {query.isPending ? (
        <LoadingState />
      ) : query.isError ? (
        <QueryErrorState error={query.error} onRetry={() => query.refetch()} />
      ) : shown.length === 0 ? (
        <EmptyState>
          {attachments.length === 0
            ? "No attachments yet."
            : `No ${KINDS.find((k) => k.kind === kind)?.label.toLowerCase()} attached.`}
        </EmptyState>
      ) : (
        <ul className="overflow-hidden rounded-[10px] border border-line">
          {shown.map((a) => {
            const ext = extOf(a.file_name);
            const reason = removeReason(a);
            return (
              <li key={a.id} className="grid grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-3 border-t border-line-soft px-3 py-2.5 first:border-t-0">
                <span
                  aria-hidden
                  className={cn(
                    "flex size-10 items-center justify-center rounded-lg text-[10px] font-bold uppercase",
                    TILE[ext] ?? "bg-brand-soft text-brand-dark"
                  )}
                >
                  {ext || "file"}
                </span>
                <span className="min-w-0">
                  <button type="button" onClick={() => onOpen(a)} className="block max-w-full truncate text-left font-semibold text-ink hover:underline">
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
