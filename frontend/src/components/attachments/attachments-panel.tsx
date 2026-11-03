"use client";

import * as React from "react";
import { Loader2, Paperclip, Trash2 } from "lucide-react";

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
import { useSession } from "@/stores/session";
import { usePageBanner } from "@/stores/page-banner";

const errorMessage = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);

// Drop-in file list + uploader for any entity that registered with the backend
// attachments service. Uploads happen immediately, so the entity must already
// exist (render it only for a saved record). `readOnly` hides upload and remove.
export function AttachmentsPanel({
  entityType,
  entityId,
  readOnly = false,
}: {
  entityType: string;
  entityId: string;
  readOnly?: boolean;
}) {
  const { data: attachments = [], isPending, isError, error } = useAttachments(entityType, entityId);
  const upload = useUploadAttachment(entityType, entityId);
  const remove = useDeleteAttachment(entityType, entityId);
  const me = useSession((s) => s.user);
  const banner = usePageBanner();
  const inputRef = React.useRef<HTMLInputElement>(null);

  // Mirrors the server rule (uploader or Manager/Admin); the server enforces it.
  const canRemove = (a: Attachment) =>
    !readOnly && !!me && (a.uploaded_by === me.id || me.role.code === "ADMIN" || me.role.code === "SALES_HEAD");

  const onPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    for (const file of files) {
      try {
        await upload.mutateAsync(file);
        banner.showSuccess(`${file.name} uploaded.`);
      } catch (err) {
        banner.showError(errorMessage(err, `Could not upload ${file.name}.`));
      }
    }
  };

  const onRemove = (a: Attachment) =>
    remove.mutate(a.id, {
      onSuccess: () => banner.showSuccess(`${a.file_name} removed.`),
      onError: (err) => banner.showError(errorMessage(err, "Could not remove the file.")),
    });

  const onOpen = (a: Attachment) =>
    openAttachment(a).catch((err) => banner.showError(errorMessage(err, "Could not open the file.")));

  return (
    <section aria-label="Attachments" className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-sm font-bold tracking-wide text-slate-800">
          <Paperclip className="size-4" />
          Attachments
        </h3>
        {readOnly ? null : (
          <>
            <input
              ref={inputRef}
              type="file"
              multiple
              accept={ATTACHMENT_ACCEPT}
              className="hidden"
              onChange={onPick}
            />
            <Button
              type="button"
              variant="secondary"
              disabled={upload.isPending}
              onClick={() => inputRef.current?.click()}
            >
              {upload.isPending ? <Loader2 className="size-4 animate-spin" /> : <Paperclip className="size-4" />}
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
              <button
                type="button"
                onClick={() => onOpen(a)}
                className="font-semibold text-[#1a6fc4] hover:underline"
              >
                View
              </button>
              {canRemove(a) ? (
                <button
                  type="button"
                  aria-label={`Remove ${a.file_name}`}
                  disabled={remove.isPending}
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
