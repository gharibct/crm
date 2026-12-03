import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "./client";

// Files on any entity that supports attachments (backend services/attachments.py).
// `entityType` is the string the entity registered with, e.g. "item".
export type Attachment = {
  id: string;
  entity_type: string;
  entity_id: string;
  file_name: string;
  file_size: number;
  uploaded_by: string | null;
  uploaded_by_name: string;
  created_at: string;
};

// Keep in step with ALLOWED_EXTENSIONS in the backend service.
export const ATTACHMENT_ACCEPT = ".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.csv,.txt,.png,.jpg,.jpeg";

const basePath = (entityType: string, entityId: string) => `/attachments/${entityType}/${entityId}`;
const listKey = (entityType: string, entityId: string | null | undefined) =>
  ["attachments", entityType, entityId ?? null] as const;

export function useAttachments(entityType: string, entityId: string | null | undefined) {
  return useQuery({
    queryKey: listKey(entityType, entityId),
    queryFn: () => api.get<Attachment[]>(basePath(entityType, entityId!)),
    enabled: !!entityId,
  });
}

export function useUploadAttachment(entityType: string, entityId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (file: File) => {
      const formData = new FormData();
      formData.append("file", file);
      return api.postForm<Attachment>(basePath(entityType, entityId), formData);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: listKey(entityType, entityId) }),
  });
}

export function useDeleteAttachment(entityType: string, entityId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (attachmentId: string) => api.delete<void>(`${basePath(entityType, entityId)}/${attachmentId}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: listKey(entityType, entityId) }),
  });
}

// A plain <a href> can't send the session/API-key headers, so fetch a Blob and
// open it in a new tab (types the browser can render) or save it.
export async function openAttachment(
  attachment: Pick<Attachment, "id" | "entity_type" | "entity_id" | "file_name">
): Promise<void> {
  const blob = await api.getBlob(`${basePath(attachment.entity_type, attachment.entity_id)}/${attachment.id}`);
  const url = URL.createObjectURL(blob);
  if (/\.(pdf|png|jpe?g|txt)$/i.test(attachment.file_name)) {
    window.open(url, "_blank", "noopener");
  } else {
    const link = document.createElement("a");
    link.href = url;
    link.download = attachment.file_name;
    link.click();
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
