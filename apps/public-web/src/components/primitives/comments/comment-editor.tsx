"use client";

// The editor lives in @repo/rich-text, the same one as in the ERP. The public site has no
// file storage for comments, so file upload stays off here.
import { CommentEditor as SharedCommentEditor } from "@repo/rich-text/comments";
import type { CommentEditorProps } from "./comment-types";

export function CommentEditor(props: CommentEditorProps) {
  return <SharedCommentEditor {...props} upload={props.upload ?? null} />;
}
