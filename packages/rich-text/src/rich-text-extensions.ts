import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import CharacterCount from "@tiptap/extension-character-count";
import TextAlign from "@tiptap/extension-text-align";
import Typography from "@tiptap/extension-typography";
import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import { Details, DetailsContent, DetailsSummary } from "@tiptap/extension-details";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import { Markdown } from "@tiptap/markdown";
import { getSchema, type AnyExtension, type JSONContent } from "@tiptap/core";
import type { Schema } from "@tiptap/pm/model";
import { LABELS_PL, type RichTextLabels } from "./labels";
import { lowlight } from "./code-highlight";
import type { RichTextVariant } from "./rich-text-types";
import { buildEntityMention } from "./mention/entity-mention";
import type { MentionOptions } from "./mention/mention-types";
import { Indent } from "./extensions/indent";
import { MoveBlock } from "./extensions/move-block";
import { IsolateSelection } from "./extensions/isolate-selection";
import { Callout, TextColor, TextHighlight } from "./extensions/formatting";
import { TableOfContents } from "./extensions/table-of-contents";
import { DragHandle } from "./extensions/drag-handle";
import { FileDrop, RichTextImage, type RichTextFileUploader } from "./extensions/media";
import { SearchReplace } from "./extensions/search-replace";
import { SlashMenu } from "./extensions/slash-menu";
import { EmojiSuggest } from "./extensions/emoji";
import { MarkdownPaste } from "./extensions/markdown-paste";

export interface BuildExtensionsOptions {
  /** Where the editor is shown; changes only its chrome, never what can be written. */
  variant?: RichTextVariant;
  placeholder?: string;
  maxLength?: number;
  /** "@" suggestions; without them saved mentions still show and "@" is plain text. */
  mention?: MentionOptions;
  /** Pasted, dropped and picked files go here; without it images are inserted by URL only. */
  upload?: RichTextFileUploader | null;
  labels?: RichTextLabels;
}

/**
 * The one schema every editor uses: the same nodes, marks and shortcuts in
 * notes, descriptions, forms, comments and chat. Content written in one place
 * can always be opened in any other without losing anything.
 */
export function buildExtensions(options: BuildExtensionsOptions = {}): AnyExtension[] {
  const { variant = "field", placeholder, maxLength, mention, upload = null } = options;
  const labels = options.labels ?? LABELS_PL;

  const extensions: AnyExtension[] = [
    StarterKit.configure({
      heading: { levels: [1, 2, 3, 4] },
      codeBlock: false,
      link: { openOnClick: false, autolink: true, defaultProtocol: "https" },
    }),
    CodeBlockLowlight.configure({ lowlight, HTMLAttributes: { class: "rt-code-block" } }),
    TextAlign.configure({
      types: ["heading", "paragraph"],
      alignments: ["left", "center", "right"],
    }),
    Indent,
    MoveBlock,
    IsolateSelection,
    TextColor,
    TextHighlight,
    Typography.configure({
      // Quotes stay as typed: „Polish” and "English" ones differ.
      openDoubleQuote: false,
      closeDoubleQuote: false,
      openSingleQuote: false,
      closeSingleQuote: false,
    }),
    TaskList,
    TaskItem.configure({ nested: true }),
    TableKit.configure({ table: { resizable: false, HTMLAttributes: { class: "rt-table" } } }),
    Callout,
    Details.configure({ persist: true, HTMLAttributes: { class: "rt-details" } }),
    DetailsSummary,
    DetailsContent,
    TableOfContents,
    RichTextImage,
    FileDrop.configure({ upload }),
    SearchReplace,
    Markdown,
    MarkdownPaste,
    EmojiSuggest,
    buildEntityMention(mention),
    CharacterCount.configure(maxLength !== undefined ? { limit: maxLength } : {}),
  ];

  // The field's own hint while it is empty; afterwards, on the empty line with the
  // caret, a reminder of "/" (Notion). Section titles always say what they are for.
  const slashHint = variant === "chat" ? "" : labels.slashHint;
  if (placeholder || slashHint) {
    extensions.push(
      Placeholder.configure({
        placeholder: ({ editor, node }) => {
          if (node.type.name === "detailsSummary") return labels.detailsSummary;
          if (editor.isEmpty) return placeholder ?? "";
          return node.type.name === "paragraph" ? slashHint : "";
        },
        includeChildren: false,
      })
    );
  }

  // Chat keeps "/" for the app's own commands; everywhere else it opens the block list.
  if (variant !== "chat") {
    extensions.push(SlashMenu.configure({ labels, upload }));
  }

  if (variant === "document") {
    extensions.push(DragHandle.configure({ label: labels.dragBlock }));
  }

  return extensions;
}

let cachedSchema: Schema | null = null;

/** The editor's schema (the same for every variant). */
export function richTextSchema(): Schema {
  cachedSchema ??= getSchema(buildExtensions({ variant: "field" }));
  return cachedSchema;
}

const TEXT_CONTAINERS = new Set(["heading", "codeBlock", "detailsSummary"]);

function cleanNode(node: JSONContent, schema: Schema): JSONContent[] {
  if (node.type === "text") {
    const marks = node.marks?.filter((mark) => mark.type && schema.marks[mark.type]);
    return [{ ...node, marks: marks?.length ? marks : undefined }];
  }
  const known = node.type ? schema.nodes[node.type] : undefined;
  const children = (node.content ?? []).flatMap((child) => cleanNode(child, schema));
  if (known) return [{ ...node, content: node.content ? children : undefined }];
  // An unknown node: keep what is inside it
  if (!children.length) return [];
  const inline = children.every((child) => child.type === "text" || child.type === "hardBreak");
  return inline ? [{ type: "paragraph", content: children }] : children;
}

function plainParagraphs(value: JSONContent): JSONContent {
  const lines: string[] = [];
  const walk = (node: JSONContent) => {
    if (node.type === "text") lines[lines.length - 1] += node.text ?? "";
    else {
      if (node.type && (node.type === "paragraph" || TEXT_CONTAINERS.has(node.type)))
        lines.push("");
      node.content?.forEach(walk);
    }
  };
  lines.push("");
  walk(value);
  return {
    type: "doc",
    content: lines
      .filter((line, i) => line.length || i === 0)
      .map((line) =>
        line
          ? { type: "paragraph", content: [{ type: "text", text: line }] }
          : { type: "paragraph" }
      ),
  };
}

/**
 * A document the editor can always open. Tiptap drops the whole document when
 * one node is unknown, and saving would then erase it; here unknown nodes and
 * marks are unwrapped instead, and anything still invalid falls back to its
 * text in plain paragraphs.
 */
export function sanitizeForEditor(
  value: JSONContent,
  schema: Schema = richTextSchema()
): JSONContent {
  const tryParse = (doc: JSONContent) => {
    const node = schema.nodeFromJSON(doc);
    node.check();
    return doc;
  };
  try {
    return tryParse(value);
  } catch {
    try {
      const cleaned = cleanNode(value, schema)[0];
      if (cleaned?.type === "doc") return tryParse(cleaned);
    } catch {
      // fall through
    }
    return plainParagraphs(value);
  }
}
