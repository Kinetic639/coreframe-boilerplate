import { Extension, type CommandProps, type Editor } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    indent: {
      /** Moves the selected paragraphs and headings one step right (lists: nests the item). */
      indent: () => ReturnType;
      /** Moves them one step left (lists: lifts the item). */
      outdent: () => ReturnType;
    };
  }
}

export const MAX_INDENT = 8;
const INDENTABLE = new Set(["paragraph", "heading"]);
const LIST_ITEMS = ["listItem", "taskItem"] as const;

function clamp(value: number) {
  return Math.max(0, Math.min(MAX_INDENT, Number.isFinite(value) ? Math.round(value) : 0));
}

function inListItem(editor: Editor) {
  return LIST_ITEMS.some((name) => editor.isActive(name));
}

interface IndentStorage {
  /** Esc was the last key: the next Tab leaves the editor (keyboard users are never trapped). */
  escaped: boolean;
}

/**
 * Indentation of paragraphs and headings (`indent` 0–8, drawn as a left margin)
 * with Tab / Shift+Tab, like Google Docs. In a list Tab nests the item instead,
 * in a table it moves between cells and in a code block it types two spaces.
 * Esc then Tab moves the focus out of the editor.
 */
export const Indent = Extension.create<Record<string, never>, IndentStorage>({
  name: "indent",

  addStorage() {
    return { escaped: false };
  },

  addGlobalAttributes() {
    return [
      {
        types: [...INDENTABLE],
        attributes: {
          indent: {
            default: 0,
            parseHTML: (element) => clamp(Number(element.getAttribute("data-indent") ?? 0)),
            renderHTML: (attributes) =>
              attributes.indent ? { "data-indent": String(attributes.indent) } : {},
          },
        },
      },
    ];
  },

  addCommands() {
    const shift =
      (delta: number) =>
      () =>
      ({ editor, state, tr, dispatch, commands }: CommandProps) => {
        if (inListItem(editor)) {
          const name = editor.isActive("taskItem") ? "taskItem" : "listItem";
          return delta > 0 ? commands.sinkListItem(name) : commands.liftListItem(name);
        }
        const { from, to } = state.selection;
        let changed = false;
        state.doc.nodesBetween(from, to, (node, pos) => {
          if (!INDENTABLE.has(node.type.name)) return true;
          const current = clamp(Number(node.attrs.indent ?? 0));
          const next = clamp(current + delta);
          if (next !== current) {
            if (dispatch) tr.setNodeMarkup(pos, undefined, { ...node.attrs, indent: next });
            changed = true;
          }
          return false;
        });
        return changed;
      };
    return {
      indent: shift(1),
      outdent: shift(-1),
    };
  },

  addKeyboardShortcuts() {
    const handle = (forward: boolean) => () => {
      const editor = this.editor;
      if (this.storage.escaped) {
        this.storage.escaped = false;
        return false;
      }
      // Tables move between cells, mention and "/" lists pick with Tab: let them.
      if (editor.isActive("table")) return false;
      if (editor.isActive("codeBlock")) {
        return forward ? editor.commands.insertContent("  ") : true;
      }
      if (inListItem(editor)) {
        const name = editor.isActive("taskItem") ? "taskItem" : "listItem";
        if (forward) editor.commands.sinkListItem(name);
        else editor.commands.liftListItem(name);
        // The first item cannot be nested: keep the focus in the editor anyway.
        return true;
      }
      if (forward) editor.commands.indent();
      else editor.commands.outdent();
      return true;
    };
    return {
      Tab: handle(true),
      "Shift-Tab": handle(false),
    };
  },

  addProseMirrorPlugins() {
    const storage = this.storage;
    return [
      new Plugin({
        key: new PluginKey("indentEscape"),
        props: {
          handleKeyDown: (_view, event) => {
            if (event.key === "Escape") storage.escaped = true;
            else if (event.key !== "Tab" && event.key !== "Shift") storage.escaped = false;
            return false;
          },
        },
      }),
    ];
  },
});
