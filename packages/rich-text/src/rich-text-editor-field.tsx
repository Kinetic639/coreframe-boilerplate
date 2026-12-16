"use client";

import { useEffect, useMemo, useRef } from "react";
import { useEditor, useEditorState, EditorContent } from "@tiptap/react";
import { cn } from "@repo/ui/utils";
import { buildExtensions, sanitizeForEditor } from "./rich-text-extensions";
import { RichTextToolbar } from "./rich-text-toolbar";
import { RichTextBubbleMenu } from "./rich-text-bubble-menu";
import { createEmptyRichText, toPlainRichText } from "./rich-text-utils";
import { useRichTextLabels } from "./labels";
import { uploadingCount } from "./extensions/media";
import type { RichTextEditorFieldProps, RichTextVariant } from "./rich-text-types";

/** Height of the writing area per variant; everything else is the same. */
const CONTENT_HEIGHT: Record<RichTextVariant, string> = {
  document: "[&_.ProseMirror]:min-h-[200px]",
  field: "[&_.ProseMirror]:min-h-[100px]",
  comment: "[&_.ProseMirror]:min-h-[52px]",
  chat: "[&_.ProseMirror]:min-h-[24px]",
};

function WordCount({
  editor,
  labels,
  maxLength,
}: {
  editor: NonNullable<ReturnType<typeof useEditor>>;
  labels: ReturnType<typeof useRichTextLabels>;
  maxLength?: number;
}) {
  const counts = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const storage = (
        e?.storage as { characterCount?: { characters: () => number; words: () => number } }
      ).characterCount;
      return { characters: storage?.characters() ?? 0, words: storage?.words() ?? 0 };
    },
  })!;
  const atLimit = maxLength !== undefined && counts.characters >= maxLength;
  return (
    <div
      className={cn(
        "px-3 py-1.5 text-right text-xs",
        atLimit ? "text-destructive" : "text-muted-foreground"
      )}
    >
      {maxLength !== undefined
        ? `${counts.characters} / ${maxLength}`
        : labels.wordCount(counts.words, counts.characters)}
    </div>
  );
}

/** "Uploading…" while pasted, dropped or picked files are on their way. */
function UploadStatus({
  editor,
  labels,
}: {
  editor: NonNullable<ReturnType<typeof useEditor>>;
  labels: ReturnType<typeof useRichTextLabels>;
}) {
  const count = useEditorState({
    editor,
    selector: ({ editor: e }) => (e ? uploadingCount(e) : 0),
  });
  if (!count) return null;
  return (
    <div
      role="status"
      className="flex items-center gap-2 px-3 py-1.5 text-xs text-muted-foreground"
    >
      <span className="h-3 w-3 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-muted-foreground" />
      {labels.uploading(count)}
    </div>
  );
}

/**
 * The rich text editor. One schema and one set of tools everywhere; the
 * variant only sets the height, the block drag handles and the word count.
 */
export function RichTextEditorField({
  value,
  onChange,
  placeholder,
  disabled = false,
  variant = "field",
  maxLength,
  className,
  contentClassName,
  label,
  error,
  id,
  mention,
  upload = null,
  autoFocus = false,
  labels: labelOverrides,
  stickyToolbar = false,
  onSubmitShortcut,
}: RichTextEditorFieldProps) {
  const labels = useRichTextLabels(labelOverrides);
  const isInternalUpdate = useRef(false);
  const lastEmitted = useRef<string | null>(null);
  const onSubmitRef = useRef(onSubmitShortcut);
  useEffect(() => {
    onSubmitRef.current = onSubmitShortcut;
  }, [onSubmitShortcut]);

  // The schema and its menus are fixed for the editor's lifetime
  const extensions = useMemo(
    () => buildExtensions({ variant, placeholder, maxLength, mention, upload, labels }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const editor = useEditor({
    extensions,
    content: sanitizeForEditor(value ?? createEmptyRichText()),
    immediatelyRender: false,
    editable: !disabled,
    autofocus: autoFocus ? "end" : false,
    editorProps: {
      attributes: {
        class: "rt-content",
        ...(id ? { id } : {}),
        ...(label ? { "aria-label": label } : {}),
      },
      handleKeyDown: (_view, event) => {
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && onSubmitRef.current) {
          event.preventDefault();
          onSubmitRef.current();
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor: e }) => {
      isInternalUpdate.current = true;
      const next = toPlainRichText(e.getJSON());
      lastEmitted.current = JSON.stringify(next);
      onChange(next);
    },
  });

  // Sync external value changes (e.g. form reset) without resetting the cursor on user edits
  useEffect(() => {
    if (!editor || isInternalUpdate.current) {
      isInternalUpdate.current = false;
      return;
    }
    const incoming = sanitizeForEditor(value ?? createEmptyRichText());
    const serialized = JSON.stringify(incoming);
    if (serialized === lastEmitted.current) return;
    if (serialized !== JSON.stringify(editor.getJSON())) {
      editor.commands.setContent(incoming);
    }
  }, [editor, value]);

  // Sync disabled/editable state
  useEffect(() => {
    if (!editor) return;
    editor.setEditable(!disabled);
  }, [editor, disabled]);

  const showCount = variant === "document" || maxLength !== undefined;

  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      {label && (
        <label
          htmlFor={id}
          className="text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70"
        >
          {label}
        </label>
      )}

      <div
        className={cn(
          "rounded-md border border-input bg-background shadow-sm transition-colors",
          "focus-within:ring-1 focus-within:ring-ring",
          error && "border-destructive focus-within:ring-destructive",
          disabled && "cursor-not-allowed opacity-60"
        )}
        data-rich-text-variant={variant}
      >
        {editor && (
          <RichTextToolbar
            editor={editor}
            labels={labels}
            variant={variant}
            disabled={disabled}
            upload={upload}
            sticky={stickyToolbar}
          />
        )}
        {editor && <RichTextBubbleMenu editor={editor} labels={labels} />}

        <EditorContent
          editor={editor}
          className={cn(
            "relative px-3 py-2 text-sm",
            "[&_.ProseMirror]:outline-none",
            variant === "document" && "pl-8",
            CONTENT_HEIGHT[variant],
            contentClassName
          )}
        />

        {editor && <UploadStatus editor={editor} labels={labels} />}
        {editor && showCount && <WordCount editor={editor} labels={labels} maxLength={maxLength} />}
      </div>

      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
