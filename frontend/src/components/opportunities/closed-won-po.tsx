"use client";

import * as React from "react";
import { Loader2, Upload } from "lucide-react";

import { Field } from "@/components/forms/form-primitives";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { ATTACHMENT_ACCEPT, useAttachments, useUploadAttachment } from "@/lib/api/attachments";
import { ApiError } from "@/lib/api/client";

export type PoContract = { number: string; attachmentId: string };
export type PoContractErrors = { number?: string; attachment?: string };

/** What is still missing before Closed Won can be saved (both are mandatory, decision 2026-12-03). */
export function poContractErrors(po: PoContract): PoContractErrors {
  return {
    ...(po.number.trim() ? {} : { number: "Enter the PO / Contract Number." }),
    ...(po.attachmentId ? {} : { attachment: "Attach the PO / Contract file." }),
  };
}

// The PO / Contract file is one of the opportunity's attachments: pick a file already attached, or upload one here
// (it is added to the Attachments tab straight away, and stays there if the stage change is cancelled).
export function ClosedWonPo({
  opportunityId,
  value,
  onChange,
  errors,
}: {
  opportunityId: string;
  value: PoContract;
  onChange: (next: PoContract) => void;
  errors: PoContractErrors;
}) {
  const files = useAttachments("opportunity", opportunityId);
  const upload = useUploadAttachment("opportunity", opportunityId);
  const [uploadError, setUploadError] = React.useState<string | null>(null);
  const inputId = React.useId();

  const onPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploadError(null);
    upload.mutate(file, {
      onSuccess: (created) => onChange({ ...value, attachmentId: created.id }),
      onError: (err) => setUploadError(err instanceof ApiError ? err.message : "The file could not be uploaded."),
    });
  };

  return (
    <div className="col-span-2 grid grid-cols-2 gap-4 [&>*]:min-w-0">
      <Field label="PO / Contract Number" htmlFor="tr-po-number" required error={errors.number}>
        <Input
          id="tr-po-number"
          className="h-11"
          maxLength={100}
          value={value.number}
          aria-invalid={!!errors.number}
          onChange={(e) => onChange({ ...value, number: e.target.value })}
        />
      </Field>
      <Field
        label="PO / Contract Attachment"
        htmlFor="tr-po-file"
        required
        error={uploadError ?? errors.attachment}
        hint="Choose a file already attached, or upload one."
      >
        <div className="flex min-w-0 gap-2">
          <NativeSelect
            id="tr-po-file"
            wrapperClassName="min-w-0 flex-1"
            value={value.attachmentId}
            aria-invalid={!!errors.attachment}
            disabled={files.isPending || upload.isPending}
            onChange={(e) => onChange({ ...value, attachmentId: e.target.value })}
          >
            <option value="">{files.isPending ? "Loading files…" : files.isError ? "Files could not be loaded" : "Select…"}</option>
            {(files.data ?? []).map((f) => (
              <option key={f.id} value={f.id}>
                {f.file_name}
              </option>
            ))}
          </NativeSelect>
          <Button type="button" variant="outline" className="h-11 shrink-0" disabled={upload.isPending} asChild>
            <label htmlFor={inputId} className="cursor-pointer">
              {upload.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Upload className="size-4" aria-hidden />}
              Upload
            </label>
          </Button>
          <input id={inputId} type="file" accept={ATTACHMENT_ACCEPT} className="sr-only" disabled={upload.isPending} onChange={onPick} />
        </div>
      </Field>
    </div>
  );
}
