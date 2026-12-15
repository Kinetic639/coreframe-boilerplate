import { Extension, type Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    searchReplace: {
      setSearchTerm: (term: string) => ReturnType;
      setReplaceTerm: (term: string) => ReturnType;
      nextSearchResult: () => ReturnType;
      previousSearchResult: () => ReturnType;
      replaceCurrent: () => ReturnType;
      replaceAll: () => ReturnType;
      clearSearch: () => ReturnType;
    };
  }
}

export interface SearchMatch {
  from: number;
  to: number;
}

export interface SearchReplaceStorage {
  term: string;
  replacement: string;
  results: SearchMatch[];
  index: number;
  /** Bumped on every change, so a panel can re-read the storage. */
  version: number;
}

const key = new PluginKey("searchReplace");

/** Case-insensitive matches of `term` in the document's text blocks. */
function findMatches(doc: PMNode, term: string): SearchMatch[] {
  const needle = term.toLocaleLowerCase();
  if (!needle) return [];
  const out: SearchMatch[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    // Text and inline nodes as one string, each inline node one character
    let text = "";
    const offsets: number[] = [];
    node.forEach((child, offset) => {
      const piece = child.isText ? (child.text ?? "") : "￼";
      for (let i = 0; i < piece.length; i += 1) offsets.push(pos + 1 + offset + i);
      text += piece;
    });
    const haystack = text.toLocaleLowerCase();
    let at = haystack.indexOf(needle);
    while (at !== -1) {
      const from = offsets[at]!;
      const last = offsets[at + needle.length - 1]!;
      out.push({ from, to: last + 1 });
      at = haystack.indexOf(needle, at + needle.length);
    }
    return false;
  });
  return out;
}

function storageOf(editor: Editor): SearchReplaceStorage {
  return (editor.storage as unknown as Record<string, SearchReplaceStorage>).searchReplace!;
}

export function getSearchState(editor: Editor): SearchReplaceStorage {
  return storageOf(editor);
}

/** Find and replace (Ctrl/Cmd+F opens the panel; matches are marked in the text). */
export const SearchReplace = Extension.create<Record<string, never>, SearchReplaceStorage>({
  name: "searchReplace",

  addStorage() {
    return { term: "", replacement: "", results: [], index: 0, version: 0 };
  },

  addCommands() {
    const refresh = (editor: Editor) => {
      const storage = storageOf(editor);
      storage.results = findMatches(editor.state.doc, storage.term);
      if (storage.index >= storage.results.length) storage.index = 0;
      storage.version += 1;
    };
    const reveal = (editor: Editor) => {
      const storage = storageOf(editor);
      const match = storage.results[storage.index];
      if (!match) return;
      const { view } = editor;
      view.dispatch(
        view.state.tr
          .setSelection(TextSelection.create(view.state.doc, match.from, match.to))
          .scrollIntoView()
          .setMeta(key, true)
      );
    };
    return {
      setSearchTerm:
        (term) =>
        ({ editor, tr }) => {
          const storage = storageOf(editor);
          storage.term = term;
          storage.index = 0;
          refresh(editor);
          tr.setMeta(key, true);
          return true;
        },
      setReplaceTerm:
        (term) =>
        ({ editor }) => {
          storageOf(editor).replacement = term;
          return true;
        },
      nextSearchResult:
        () =>
        ({ editor }) => {
          const storage = storageOf(editor);
          if (!storage.results.length) return false;
          storage.index = (storage.index + 1) % storage.results.length;
          storage.version += 1;
          setTimeout(() => reveal(editor));
          return true;
        },
      previousSearchResult:
        () =>
        ({ editor }) => {
          const storage = storageOf(editor);
          if (!storage.results.length) return false;
          storage.index = (storage.index - 1 + storage.results.length) % storage.results.length;
          storage.version += 1;
          setTimeout(() => reveal(editor));
          return true;
        },
      replaceCurrent:
        () =>
        ({ editor, tr, dispatch }) => {
          const storage = storageOf(editor);
          const match = storage.results[storage.index];
          if (!match) return false;
          if (dispatch) {
            if (storage.replacement) tr.insertText(storage.replacement, match.from, match.to);
            else tr.delete(match.from, match.to);
            tr.setMeta(key, true);
          }
          return true;
        },
      replaceAll:
        () =>
        ({ editor, tr, dispatch }) => {
          const storage = storageOf(editor);
          if (!storage.results.length) return false;
          if (dispatch) {
            // From the end, so earlier positions stay valid
            for (const match of [...storage.results].reverse()) {
              if (storage.replacement) tr.insertText(storage.replacement, match.from, match.to);
              else tr.delete(match.from, match.to);
            }
            tr.setMeta(key, true);
          }
          return true;
        },
      clearSearch:
        () =>
        ({ editor, tr }) => {
          const storage = storageOf(editor);
          storage.term = "";
          storage.results = [];
          storage.index = 0;
          storage.version += 1;
          tr.setMeta(key, true);
          return true;
        },
    };
  },

  addKeyboardShortcuts() {
    return {
      // Opens the toolbar's panel; without a toolbar the browser's own search runs
      "Mod-f": () => {
        const event = new CustomEvent("rt-open-search", { cancelable: true });
        return !this.editor.view.dom.dispatchEvent(event);
      },
    };
  },

  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin({
        key,
        state: {
          init: () => DecorationSet.empty,
          apply: (tr, old, _oldState, newState) => {
            const storage = storageOf(editor);
            if (!tr.docChanged && !tr.getMeta(key)) return old.map(tr.mapping, tr.doc);
            if (tr.docChanged) {
              storage.results = findMatches(newState.doc, storage.term);
              if (storage.index >= storage.results.length) storage.index = 0;
              storage.version += 1;
            }
            if (!storage.term) return DecorationSet.empty;
            return DecorationSet.create(
              newState.doc,
              storage.results.map((match, i) =>
                Decoration.inline(match.from, match.to, {
                  class:
                    i === storage.index ? "rt-search-match rt-search-current" : "rt-search-match",
                })
              )
            );
          },
        },
        props: {
          decorations(state) {
            return key.getState(state) as DecorationSet;
          },
        },
      }),
    ];
  },
});
