import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";

/** Lines that only Markdown would write: headings, lists, quotes, fences, tables, links, bold. */
const MARKDOWN_HINTS = [
  /^#{1,6}\s+\S/m,
  /^\s*[-*+]\s+\[[ xX]\]\s/m,
  /^\s*[-*+]\s+\S/m,
  /^\s*\d+[.)]\s+\S/m,
  /^>\s?\S/m,
  /^```/m,
  /^\|.+\|\s*$/m,
  /\[[^\]]+\]\((https?:\/\/|\/)[^)]+\)/,
  /\*\*[^*\n]+\*\*/,
  /^\s*(---|\*\*\*)\s*$/m,
];

export function looksLikeMarkdown(text: string): boolean {
  if (!text.includes("\n") && !/\*\*|\[[^\]]+\]\(|^#{1,6}\s/.test(text)) return false;
  return MARKDOWN_HINTS.filter((hint) => hint.test(text)).length >= 1;
}

/**
 * Plain text that looks like Markdown (from ChatGPT, GitHub, Obsidian, a .md
 * file) is pasted formatted. Text with HTML (Word, Google Docs, web pages) and
 * pastes inside a code block keep the normal handling.
 */
export const MarkdownPaste = Extension.create({
  name: "markdownPaste",

  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin({
        key: new PluginKey("markdownPaste"),
        props: {
          handlePaste: (_view, event) => {
            const data = event.clipboardData;
            if (!data || data.files.length) return false;
            if (data.types.includes("text/html")) return false;
            if (editor.isActive("codeBlock")) return false;
            const text = data.getData("text/plain");
            if (!text || !looksLikeMarkdown(text) || !editor.markdown) return false;
            try {
              const json = editor.markdown.parse(text);
              event.preventDefault();
              editor.commands.insertContent(json.type === "doc" ? (json.content ?? []) : json);
              return true;
            } catch {
              return false;
            }
          },
        },
      }),
    ];
  },
});
