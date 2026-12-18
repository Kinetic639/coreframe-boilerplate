import type { ReactNode } from "react";
import type { RichTextFileUploader, RichTextValue } from "../rich-text-types";
import type { MentionItem, MentionOptions } from "../mention/mention-types";

export type CommentDensity = "default" | "compact";

export interface CommentAuthor {
  name: string;
  /** The author's user id (the app shows the Ambra badge of an Ambra administrator) */
  userId?: string | null;
  avatarUrl?: string | null;
  fallback?: string;
  email?: string | null;
  profileHref?: string | null;
  profileLabel?: string;
}

export interface CommentEditorProps {
  value: RichTextValue;
  onChange: (value: RichTextValue) => void;
  onSubmit?: (value: RichTextValue) => void;
  author?: CommentAuthor;
  placeholder?: string;
  submitLabel?: string;
  submittingLabel?: string;
  cancelLabel?: string;
  onCancel?: () => void;
  disabled?: boolean;
  submitting?: boolean;
  maxLength?: number;
  /** Uploads pasted, dropped and picked files (images, attachments). */
  upload?: RichTextFileUploader | null;
  density?: CommentDensity;
  autoDisableSubmitWhenEmpty?: boolean;
  className?: string;
  editorClassName?: string;
  actions?: ReactNode;
  id?: string;
  /** "@" mentions of people and objects; off when omitted */
  mention?: MentionOptions;
  /** Focus the editor when it appears (opened from a collapsed "Write a comment" field). */
  autoFocus?: boolean;
}

export interface CommentRendererProps {
  /** Avatar element; defaults to initials. Ambra passes its UserAvatar with profile popover. */
  avatar?: ReactNode;
  value?: RichTextValue | null;
  author?: CommentAuthor;
  createdAt?: ReactNode;
  editedLabel?: ReactNode;
  isOwn?: boolean;
  emptyText?: string;
  density?: CommentDensity;
  className?: string;
  contentClassName?: string;
  actions?: ReactNode;
  /** How a mention is shown (link, access check); a plain "@label" tag by default */
  renderMention?: (mention: MentionItem) => ReactNode;
}
