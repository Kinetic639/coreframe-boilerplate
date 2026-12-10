import StarterKit from "@tiptap/starter-kit";
import Link from "@tiptap/extension-link";
import Placeholder from "@tiptap/extension-placeholder";
import Underline from "@tiptap/extension-underline";
import CharacterCount from "@tiptap/extension-character-count";
import TextAlign from "@tiptap/extension-text-align";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import type { AnyExtension } from "@tiptap/core";
import type { EditorMode } from "./rich-text-types";
import { buildEntityMention } from "./mention/entity-mention";
import type { MentionOptions } from "./mention/mention-types";

export function buildExtensions(options: {
  mode: EditorMode;
  placeholder?: string;
  maxLength?: number;
  mention?: MentionOptions;
}): AnyExtension[] {
  const { mode, placeholder, maxLength, mention } = options;
  const rich = mode !== "simple";

  const extensions: AnyExtension[] = [
    StarterKit.configure({
      heading: rich ? { levels: [1, 2, 3] } : false,
      blockquote: rich ? {} : false,
      code: rich ? {} : false,
      codeBlock: false,
      strike: rich ? {} : false,
    }),
    Underline,
    Link.configure({ openOnClick: false, autolink: true }),
  ];

  if (placeholder) {
    extensions.push(Placeholder.configure({ placeholder }));
  }

  if (maxLength !== undefined) {
    extensions.push(CharacterCount.configure({ limit: maxLength }));
  }

  if (mention) {
    extensions.push(buildEntityMention(mention));
  }

  if (rich) {
    extensions.push(TextAlign.configure({ types: ["heading", "paragraph"] }));
  }

  if (mode === "document") {
    extensions.push(
      TaskList,
      TaskItem.configure({ nested: true }),
      TableKit.configure({ table: { resizable: false, HTMLAttributes: { class: "rt-table" } } })
    );
  }

  return extensions;
}
