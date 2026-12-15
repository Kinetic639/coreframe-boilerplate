"use client";

import type { Editor } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import { Bold, Code, Highlighter, Italic, Quote, Strikethrough, Underline } from "lucide-react";
import { CellSelection } from "@tiptap/pm/tables";
import type { RichTextLabels } from "./labels";
import { ToolbarButton, useToolbarState } from "./rich-text-toolbar";

/**
 * Formatting next to selected text (Notion, Google Docs): the most used tools
 * without reaching for the toolbar (colours, links and styles stay there). Hidden for images, tables' cell
 * selections and code blocks.
 */
export function RichTextBubbleMenu({ editor, labels }: { editor: Editor; labels: RichTextLabels }) {
  const state = useToolbarState(editor);
  return (
    <BubbleMenu
      editor={editor}
      options={{ placement: "top", offset: 8 }}
      shouldShow={({ editor: e, state: s, from, to }) => {
        if (!e.isEditable || from === to) return false;
        if (s.selection instanceof CellSelection) return false;
        if (e.isActive("codeBlock") || e.isActive("image") || e.isActive("tableOfContents"))
          return false;
        return s.doc.textBetween(from, to, " ").trim().length > 0;
      }}
      className="z-[60] flex items-center gap-0.5 rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
    >
      <ToolbarButton
        label={labels.bold}
        active={state.bold}
        onClick={() => editor.chain().focus().toggleBold().run()}
      >
        <Bold />
      </ToolbarButton>
      <ToolbarButton
        label={labels.italic}
        active={state.italic}
        onClick={() => editor.chain().focus().toggleItalic().run()}
      >
        <Italic />
      </ToolbarButton>
      <ToolbarButton
        label={labels.underline}
        active={state.underline}
        onClick={() => editor.chain().focus().toggleUnderline().run()}
      >
        <Underline />
      </ToolbarButton>
      <ToolbarButton
        label={labels.strikethrough}
        active={state.strike}
        onClick={() => editor.chain().focus().toggleStrike().run()}
      >
        <Strikethrough />
      </ToolbarButton>
      <ToolbarButton
        label={labels.code}
        active={state.code}
        onClick={() => editor.chain().focus().toggleCode().run()}
      >
        <Code />
      </ToolbarButton>
      <ToolbarButton
        label={labels.highlight}
        active={Boolean(state.highlight)}
        onClick={() => editor.chain().focus().toggleHighlight().run()}
      >
        <Highlighter />
      </ToolbarButton>
      <ToolbarButton
        label={labels.blockquote}
        active={state.blockquote}
        onClick={() => editor.chain().focus().isolateSelection().toggleBlockquote().run()}
      >
        <Quote />
      </ToolbarButton>
    </BubbleMenu>
  );
}
