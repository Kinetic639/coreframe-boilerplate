import type { ReactNode } from "react";
import type { JSONContent } from "@tiptap/core";
import type { MentionItem, MentionOptions } from "./mention/mention-types";

export type RichTextValue = JSONContent;

/**
 * simple: text, lists and links; full: also headings, quotes and alignment;
 * document: full plus tables and checklists (notes, documents).
 */
export type EditorMode = "simple" | "full" | "document";

export interface RichTextEditorFieldProps {
  value?: RichTextValue | null;
  onChange: (value: RichTextValue) => void;
  placeholder?: string;
  disabled?: boolean;
  mode?: EditorMode;
  maxLength?: number;
  className?: string;
  contentClassName?: string;
  label?: string;
  error?: string;
  id?: string;
  /** "@" mentions: the app's suggestion list (people, objects). Off when omitted. */
  mention?: MentionOptions;
  /** Puts the cursor at the end once the editor is ready (an editor opened by a click). */
  autoFocus?: boolean;
  /** The toolbar's button names (tooltips and screen readers); English by default. */
  toolbarLabels?: Partial<RichTextToolbarLabels>;
  /** Keeps the toolbar at the top of the scrolling area while a long text is edited. */
  stickyToolbar?: boolean;
}

export interface RichTextToolbarLabels {
  heading1: string;
  heading2: string;
  heading3: string;
  bold: string;
  italic: string;
  underline: string;
  strikethrough: string;
  code: string;
  bulletList: string;
  orderedList: string;
  blockquote: string;
  horizontalRule: string;
  link: string;
  /** The prompt asking for the link's address. */
  linkPrompt: string;
  alignLeft: string;
  alignCenter: string;
  alignRight: string;
  justify: string;
  clearFormatting: string;
  undo: string;
  redo: string;
  /** document mode: checklist and table controls */
  taskList: string;
  insertTable: string;
  addRowAfter: string;
  addColumnAfter: string;
  deleteRow: string;
  deleteColumn: string;
  deleteTable: string;
  toggleHeaderRow: string;
}

export interface RichTextRendererProps {
  value?: RichTextValue | null;
  className?: string;
  prose?: boolean;
  emptyText?: string;
  /** How a mention is shown (link, access check, icon); a plain "@label" tag by default */
  renderMention?: (mention: MentionItem) => ReactNode;
}
