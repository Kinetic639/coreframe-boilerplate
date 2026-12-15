"use client";

// The editor lives in @repo/rich-text (shared with apps/requests-portal). Here it
// gets Ambra's file storage: pasted, dropped and picked files go to the active
// organization's folder.
import { RichTextEditorField as BaseRichTextEditorField } from "@repo/rich-text/rich-text-editor-field";
import { useRichTextUpload } from "@/lib/rich-text/use-rich-text-upload";
import type { RichTextEditorFieldProps } from "./rich-text-types";

export function RichTextEditorField(props: RichTextEditorFieldProps) {
  const upload = useRichTextUpload();
  return (
    <BaseRichTextEditorField
      {...props}
      upload={props.upload === undefined ? upload : props.upload}
    />
  );
}
