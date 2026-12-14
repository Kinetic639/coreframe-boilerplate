import { Extension, type AnyExtension, type Editor } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import Suggestion from "@tiptap/suggestion";
import {
  isSuggestionOpen,
  suggestionPopup,
  type SuggestionListComponent,
} from "../suggestion-popup";

/** One command offered after "/"; the app decides what `id` means */
export interface SlashCommandItem {
  id: string;
}

/**
 * "/" commands of a message box. The package owns the trigger and the popup;
 * the app owns the list (which commands, how they look) and what a command does.
 */
export interface SlashCommandOptions {
  SuggestionList: SuggestionListComponent<SlashCommandItem>;
  /** A command was picked: the box is already empty */
  onRun: (item: SlashCommandItem) => void;
}

const STORAGE = "slashCommand";

/** True while the command list is on screen (Enter then picks a command) */
export function isSlashCommandListOpen(editor: Editor): boolean {
  return isSuggestionOpen(editor, STORAGE);
}

/**
 * "/" at the very start of an empty message opens the app's command list.
 * Picking a command clears the box and calls `onRun`; nothing is sent. A "/"
 * anywhere else is plain text.
 */
export function buildSlashCommands(options: SlashCommandOptions): AnyExtension {
  return Extension.create({
    name: STORAGE,
    // Before Enter submits (100.5) and before a new paragraph (100), like the mention list
    priority: 101,
    addStorage() {
      return { open: false };
    },
    addProseMirrorPlugins() {
      return [
        Suggestion<SlashCommandItem, SlashCommandItem>({
          editor: this.editor,
          pluginKey: new PluginKey(STORAGE),
          char: "/",
          startOfLine: true,
          // Only the first paragraph's start, with nothing else in the box
          allow: ({ state, range }) => range.from === 1 && state.doc.childCount === 1,
          items: () => [],
          command: ({ editor, props: item }) => {
            editor.commands.clearContent(true);
            options.onRun(item);
          },
          render: suggestionPopup<SlashCommandItem>(
            options.SuggestionList,
            STORAGE,
            "data-command-popup"
          ),
        }),
      ];
    },
  });
}
