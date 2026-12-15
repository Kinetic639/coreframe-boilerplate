import type { ReactNode } from "react";
import type { JSONContent } from "@tiptap/core";
import type { MentionItem, MentionOptions } from "./mention/mention-types";
import type { RichTextLabels } from "./labels";
import type { RichTextFileUploader } from "./extensions/media";

export type RichTextValue = JSONContent;

/**
 * Where an editor is shown. Every variant offers exactly the same formatting;
 * the variant only changes the chrome around it:
 * - document: notes and descriptions (tall, sticky toolbar, block drag handles, word count)
 * - field: forms
 * - comment: comments (short, grows with the text, Ctrl/Cmd+Enter sends)
 * - chat: one-line message box (Enter sends, toolbar behind the "Aa" button)
 */
export type RichTextVariant = "document" | "field" | "comment" | "chat";

export type { RichTextFileUploader };

export interface RichTextEditorFieldProps {
  value?: RichTextValue | null;
  onChange: (value: RichTextValue) => void;
  placeholder?: string;
  disabled?: boolean;
  variant?: RichTextVariant;
  maxLength?: number;
  className?: string;
  contentClassName?: string;
  label?: string;
  error?: string;
  id?: string;
  /** "@" mentions: the app's suggestion list (people, objects). Off when omitted. */
  mention?: MentionOptions;
  /** Uploads pasted, dropped and picked files; without it images are added by URL only. */
  upload?: RichTextFileUploader | null;
  /** Puts the cursor at the end once the editor is ready (an editor opened by a click). */
  autoFocus?: boolean;
  /** Texts of the toolbar and menus; Polish or English by the app's locale. */
  labels?: Partial<RichTextLabels>;
  /** Keeps the toolbar at the top of the scrolling area while a long text is edited. */
  stickyToolbar?: boolean;
  /** Ctrl/Cmd+Enter (comments: send). */
  onSubmitShortcut?: () => void;
}

export interface RichTextRendererProps {
  value?: RichTextValue | null;
  className?: string;
  prose?: boolean;
  emptyText?: string;
  /** How a mention is shown (link, access check, icon); a plain "@label" tag by default */
  renderMention?: (mention: MentionItem) => ReactNode;
}
