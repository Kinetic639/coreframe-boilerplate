import { mergeAttributes, type AnyExtension, type Editor } from "@tiptap/core";
import Mention from "@tiptap/extension-mention";
import { isSuggestionOpen, suggestionPopup } from "../suggestion-popup";
import type { MentionItem, MentionOptions } from "./mention-types";
import { mentionText } from "./mention-utils";

/** True while the suggestion list is on screen (Enter then picks a row, it does not submit) */
export function isMentionListOpen(editor: Editor): boolean {
  return isSuggestionOpen(editor, "mention");
}

/**
 * "@" mentions of people and objects.
 *
 * The node stores `{ type, id, label, code, href }`. Typing "@" opens the
 * app's suggestion list next to the caret; the list fetches and filters by
 * itself (the query is passed down) and calls `onSelect` with the item.
 */
export function buildEntityMention(options?: MentionOptions): AnyExtension {
  return Mention.extend({
    addStorage() {
      return { open: false };
    },
    addAttributes() {
      const extra = (name: string) => ({
        default: null,
        parseHTML: (element: HTMLElement) => element.getAttribute(`data-mention-${name}`),
        renderHTML: (attributes: Record<string, unknown>) =>
          attributes[name] ? { [`data-mention-${name}`]: attributes[name] } : {},
      });
      return {
        ...this.parent?.(),
        type: { ...extra("type"), default: "person" },
        code: extra("code"),
        href: extra("href"),
      };
    },
  }).configure({
    HTMLAttributes: {
      class:
        "rounded bg-primary/10 px-1 py-px font-medium text-primary [&[data-mention-code]]:font-mono",
    },
    renderText: ({ node }) => mentionText(node.attrs),
    renderHTML: ({ options: nodeOptions, node }) => [
      "span",
      mergeAttributes(nodeOptions.HTMLAttributes),
      mentionText(node.attrs),
    ],
    suggestion: {
      char: "@",
      // "@jan kowalski", "@cz: filtr oleju" — the list closes itself when nothing matches
      allowSpaces: true,
      // The list component searches by itself; nothing is resolved here
      items: () => [],
      // Without a list the node still exists (saved mentions keep showing), "@" types text
      ...(options
        ? {
            render: suggestionPopup<MentionItem>(
              options.SuggestionList,
              "mention",
              "data-mention-popup"
            ),
          }
        : { allow: () => false }),
    },
  });
}
