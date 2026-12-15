"use client";

// The editor lives in @repo/rich-text (shared with apps/requests-portal). Here it
// gets Ambra's file storage for pasted, dropped and picked files.
import { CommentEditor as SharedCommentEditor } from "@repo/rich-text/comments";
import { useRichTextUpload } from "@/lib/rich-text/use-rich-text-upload";
import type { CommentEditorProps } from "./comment-types";

export function CommentEditor(props: CommentEditorProps) {
  const upload = useRichTextUpload();
  return (
    <SharedCommentEditor {...props} upload={props.upload === undefined ? upload : props.upload} />
  );
}
