"use client";

import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import { Extension, type AnyExtension } from "@tiptap/core";
import { cn } from "@repo/ui/utils";
import { isMentionListOpen } from "./mention/entity-mention";
import type { MentionOptions } from "./mention/mention-types";
import {
  buildSlashCommands,
  isSlashCommandListOpen,
  type SlashCommandOptions,
} from "./command/slash-command";
import { createEmptyRichText, extractPlainText, toPlainRichText } from "./rich-text-utils";
import type { RichTextValue } from "./rich-text-types";
import { buildExtensions, sanitizeForEditor } from "./rich-text-extensions";
import { RichTextToolbar } from "./rich-text-toolbar";
import { RichTextBubbleMenu } from "./rich-text-bubble-menu";
import { isEmojiListOpen } from "./extensions/emoji";
import { useRichTextLabels } from "./labels";

export interface CompactEditorHandle {
  focus: () => void;
  clear: () => void;
  getValue: () => RichTextValue;
  /** Replaces the content (editing an existing message) and puts the caret at the end */
  setValue: (value: RichTextValue) => void;
  /** Types text at the caret (e.g. an emoji from a picker) and focuses the box */
  insertText: (text: string) => void;
}

export interface CompactEditorProps {
  placeholder?: string;
  ariaLabel?: string;
  maxLength?: number;
  autoFocus?: boolean;
  disabled?: boolean;
  /** "@" mentions; off when omitted */
  mention?: MentionOptions;
  /** "/" commands at the start of an empty message; off when omitted */
  commands?: SlashCommandOptions;
  /** Enter (without Shift, with the mention list closed) */
  onSubmit: () => void;
  /** After every edit: the plain text of the content */
  onTextChange?: (text: string) => void;
  className?: string;
  /** Shows the full formatting toolbar above the text (the composer's "Aa" button). */
  toolbarOpen?: boolean;
  /** Classes of the toolbar row (when open). */
  toolbarClassName?: string;
}

/**
 * One-line message box that grows with its text. It has the same formatting
 * as every other editor (Markdown shortcuts, the bubble menu over selected
 * text, and the full toolbar when `toolbarOpen`). Enter submits, Shift+Enter
 * adds a line (a new item in a list). Uncontrolled — the owner reads the
 * value through the handle when sending.
 */
export const CompactEditor = forwardRef<CompactEditorHandle, CompactEditorProps>(
  function CompactEditor(
    {
      placeholder,
      ariaLabel,
      maxLength,
      autoFocus = false,
      disabled = false,
      mention,
      commands,
      onSubmit,
      onTextChange,
      className,
      toolbarOpen = false,
      toolbarClassName,
    },
    ref
  ) {
    const labels = useRichTextLabels();
    const onSubmitRef = useRef(onSubmit);
    const onTextChangeRef = useRef(onTextChange);
    useEffect(() => {
      onSubmitRef.current = onSubmit;
      onTextChangeRef.current = onTextChange;
    }, [onSubmit, onTextChange]);

    const extensions = useMemo(
      () =>
        [
          ...buildExtensions({ variant: "chat", placeholder, maxLength, mention, labels }),
          ...(commands ? [buildSlashCommands(commands)] : []),
          Extension.create({
            name: "submitOnEnter",
            // After the mention, emoji and command lists (priority 101: they pick a row with
            // Enter, or close itself when it has none) and before the default Enter (100)
            priority: 100.5,
            addKeyboardShortcuts() {
              return {
                Enter: ({ editor: current }) => {
                  // An open list picks its row with Enter
                  if (
                    isMentionListOpen(current) ||
                    isSlashCommandListOpen(current) ||
                    isEmojiListOpen(current)
                  ) {
                    return false;
                  }
                  if (current.view.composing) return false;
                  // A code block takes Enter as a new line
                  if (current.isActive("codeBlock")) return false;
                  onSubmitRef.current();
                  return true;
                },
                "Shift-Enter": ({ editor: current }) => {
                  if (current.isActive("taskItem"))
                    return current.commands.splitListItem("taskItem");
                  if (current.isActive("listItem"))
                    return current.commands.splitListItem("listItem");
                  if (current.isActive("codeBlock")) return current.commands.newlineInCode();
                  return current.commands.setHardBreak();
                },
              };
            },
          }),
        ] as AnyExtension[],
      // The schema and its lists are fixed for the editor's lifetime
      // eslint-disable-next-line react-hooks/exhaustive-deps
      []
    );

    const editor = useEditor({
      extensions,
      content: createEmptyRichText(),
      immediatelyRender: false,
      editable: !disabled,
      autofocus: autoFocus ? "end" : false,
      editorProps: {
        attributes: {
          class: "rt-content rt-compact",
          role: "textbox",
          "aria-multiline": "true",
          ...(ariaLabel ? { "aria-label": ariaLabel } : {}),
        },
      },
      onUpdate: ({ editor: current }) => {
        onTextChangeRef.current?.(extractPlainText(current.getJSON()));
      },
    });

    useEffect(() => {
      editor?.setEditable(!disabled);
    }, [editor, disabled]);

    useImperativeHandle(
      ref,
      () => ({
        focus: () => editor?.commands.focus("end"),
        clear: () => editor?.commands.clearContent(true),
        getValue: () => (editor ? toPlainRichText(editor.getJSON()) : createEmptyRichText()),
        setValue: (value) =>
          editor
            ?.chain()
            .setContent(sanitizeForEditor(value), { emitUpdate: true })
            .focus("end")
            .run(),
        insertText: (text) => editor?.chain().focus().insertContent(text).run(),
      }),
      [editor]
    );

    return (
      <div className="flex min-w-0 flex-1 flex-col">
        {editor && toolbarOpen ? (
          <RichTextToolbar
            editor={editor}
            labels={labels}
            variant="chat"
            disabled={disabled}
            className={cn("mb-1 rounded-md border", toolbarClassName)}
          />
        ) : null}
        {editor ? <RichTextBubbleMenu editor={editor} labels={labels} /> : null}
        <EditorContent
          editor={editor}
          className={cn(
            "min-w-0 flex-1 overflow-y-auto",
            "[&_.ProseMirror]:outline-none [&_.ProseMirror]:break-words",
            className
          )}
        />
      </div>
    );
  }
);
